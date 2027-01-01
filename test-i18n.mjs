// The page in English, Chinese, Japanese and French (web/i18n.js), without any server: headless
// Chrome answers the page's requests itself (DevTools Fetch interception) from web/, and
// install.json from test-server-install.json. A browser per language, each asking for it
// (--lang=zh-CN, Accept-Language and navigator.languages zh-CN; ja-JP; fr-FR; en-US).
//
//   node test-i18n.mjs [out dir]
//
// Checks, in Chinese: index.html and server.html say it in Chinese, with <html lang="zh-Hans">,
// the slogan's Chinese line first; the Language select switches to English and back at once, and
// English after the switch reads as a page loaded in English; a saved choice wins over the
// browser; no sideways scrolling at 390 px on any page. In English: every marked element and
// attribute is exactly as the HTML has it, <html lang="en">. In Japanese and French: the header,
// the safety notice, the form, Get a server with its macOS host, in that language, <html lang>
// ja and fr, the menu switching to English and back, every page fitting 390 px. Screenshots go to the out dir
// (default out/). CHROME=<binary> picks another Chrome or Chromium.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { createRequire } from "node:module";

const web = new URL("web/", import.meta.url).pathname;
const I = createRequire(import.meta.url)("./web/i18n.js");   // the tables, for what each language should say
const sample = new URL("test-server-install.json", import.meta.url).pathname;
const out = resolve(process.argv[2] || new URL("out/", import.meta.url).pathname);
mkdirSync(out, { recursive: true });
// short path: Chrome's singleton socket must fit the 107-char Unix socket limit
const base = new URL(".chrome/", import.meta.url).pathname;
mkdirSync(base, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const logs = [];
let fails = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`); if (!ok) fails++; };
// port 1 has no server: every request is answered here, with the headers the client's threads need
const ORIGIN = "http://localhost:1";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".json": "application/json",
  ".webmanifest": "application/manifest+json", ".webp": "image/webp", ".mp4": "video/mp4" };
// story.html: the language of each article a reader can see, joined
const storyShown = "[...document.querySelectorAll('article')].filter((a) => a.offsetParent !== null).map((a) => a.dataset.i18nOnly).join()";
const PAGES = ["index.html", "soul.html", "safety.html", "manual.html", "keyboard.html", "server.html", "client.html", "install.html", "release-notes.html", "story.html"];

// a headless Chrome that asks for these languages; its page, driven over DevTools
async function browser(lang) {
  const profile = mkdtempSync(join(base, "i18n-"));
  const port = 9400 + Math.floor(Math.random() * 500);
  const chrome = spawn(process.env.CHROME || "google-chrome", ["--headless=new", `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`, "--no-first-run", `--lang=${lang}`, `--accept-lang=${lang},${lang.split("-")[0]}`, "about:blank"],
    { stdio: "ignore", env: { ...process.env, TMPDIR: base, LANGUAGE: lang.replace("-", "_") } });
  chrome.on("exit", () => {   // remove the profile and Chrome's singleton-socket dir
    rmSync(profile, { recursive: true, force: true });
    for (const n of readdirSync(base)) if (n.startsWith("com.google.Chrome.")) rmSync(join(base, n), { recursive: true, force: true });
  });
  let target;
  for (let i = 0; i < 150 && !target; i++) {
    await sleep(200);
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch {}
  }
  if (!target) { console.error("Chrome did not start"); chrome.kill(); process.exit(1); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0; const pending = new Map();
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const b = { installJson: sample };
  function serve(m) {
    const path = decodeURIComponent(new URL(m.params.request.url).pathname).replace(/\/$/, "/index.html");
    let body = null;
    if (path === "/install.json") body = b.installJson && readFileSync(b.installJson);
    else if (!path.includes("..") && existsSync(join(web, path))) body = readFileSync(join(web, path));
    if (!body) return send("Fetch.fulfillRequest", { requestId: m.params.requestId, responseCode: 404, body: "" });
    send("Fetch.fulfillRequest", { requestId: m.params.requestId, responseCode: 200, body: body.toString("base64"),
      responseHeaders: [{ name: "Content-Type", value: TYPES[extname(path)] || "application/octet-stream" },
        { name: "Cross-Origin-Opener-Policy", value: "same-origin" }, { name: "Cross-Origin-Embedder-Policy", value: "require-corp" }] });
  }
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result ?? m.error); pending.delete(m.id); }
    if (m.method === "Fetch.requestPaused") serve(m);
    if (m.method === "Runtime.consoleAPICalled") logs.push(`[${lang}] ` + m.params.args.map((a) => a.value ?? a.description).join(" "));
    if (m.method === "Runtime.exceptionThrown") logs.push(`[${lang}] EXCEPTION ` + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  });
  await send("Fetch.enable", { patterns: [{ urlPattern: ORIGIN + "/*" }] });
  // the headers above isolate the page; its isolation service worker stays out of the way
  await send("Network.enable"); await send("Network.setBypassServiceWorker", { bypass: true });
  await send("Runtime.enable"); await send("Page.enable");
  b.ev = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true }))?.result?.value;
  b.width = (width) => send("Emulation.setDeviceMetricsOverride", width > 600
    ? { width, height: 900, deviceScaleFactor: 1, mobile: false } : { width, height: 844, deviceScaleFactor: 1, mobile: true });
  b.open = async (page, json = sample) => {
    b.installJson = json;
    await send("Page.navigate", { url: `${ORIGIN}/${page}` });
    for (let i = 0; i < 25 && await b.ev("document.readyState") !== "complete"; i++) await sleep(200);
    await sleep(600);   // install.json's fetch, the client's (not here), the splash's demo.json
  };
  b.screenshot = async (name) => {
    const r = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
    writeFileSync(join(out, name), Buffer.from(r.data, "base64"));
  };
  b.close = () => { ws.close(); chrome.kill(); };
  return b;
}
const text = (selector) => `document.querySelector(${JSON.stringify(selector)})?.textContent.trim()`;
const han = /[一-鿿]/;
// what the page says, without the mascots' stage: its slogan is shown for 3 s only (app.js), so on a slow machine one
// page still had it and the other did not, and the comparison failed on a right page (2026-12-23)
const pageText = `(() => {
  const stage = document.querySelector(".mascot-stage"), was = stage?.style.display;
  if (stage) stage.style.display = "none";
  const said = document.body.innerText;
  if (stage) stage.style.display = was;
  return said;
})()`;
// every marked element and attribute as the HTML file has it (English is the HTML, untouched)
const asWritten = `(async () => {
  const doc = new DOMParser().parseFromString(await (await fetch(location.pathname)).text(), "text/html");
  const mine = [...document.querySelectorAll("[data-i18n], [data-i18n-attr]")], theirs = [...doc.querySelectorAll("[data-i18n], [data-i18n-attr]")];
  if (mine.length !== theirs.length) return "count " + mine.length + " vs " + theirs.length;
  for (let i = 0; i < mine.length; i++) {
    if (mine[i].dataset.i18n && mine[i].textContent !== theirs[i].textContent) return mine[i].dataset.i18n + ": " + mine[i].textContent;
    for (const pair of (mine[i].dataset.i18nAttr || "").split(",")) {
      const name = pair.split(":")[0];
      if (mine[i].getAttribute(name) !== theirs[i].getAttribute(name)) return pair + ": " + mine[i].getAttribute(name);
    }
  }
  return "same";
})()`;

// ---- English: the pages as written
const en = await browser("en-US");
await en.width(1280);
check("en: the browser asks for English", /^en/.test(await en.ev("navigator.languages[0]")), await en.ev("navigator.languages.join()"));
const english = {};
for (const page of PAGES) {
  await en.open(page, null);   // server.html: its own line, not the cards that replace it
  const same = await en.ev(asWritten);
  check(`en: ${page} is as written, <html lang="en">`, same === "same" && await en.ev("document.documentElement.lang") === "en", same);
  english[page] = await en.ev(pageText);
}
check("en: story.html shows the English article alone", (await en.open("story.html"), await en.ev(storyShown)) === "en");
await en.open("index.html");
check("en: the form and the settings in English", await en.ev(text("#hostLabel")) === "Server" && await en.ev(text("#sessionSummary")) === "recommended"
  && /^FreeRDP's default order: HEVC/.test(await en.ev(text("#codecHint"))));   // the hint since 20261201.2 (this check said the older one)
check("en: the Language select shows Auto, before Theme", await en.ev("document.getElementById('lang').value") === "auto"
  && await en.ev("document.getElementById('lang').closest('label').nextElementSibling.querySelector('#theme') !== null"));
en.close();

// ---- Chinese: what a browser that asks for zh-CN shows
const zh = await browser("zh-CN");
check("zh: the browser asks for Chinese", /^zh/.test(await zh.ev("navigator.languages[0]")), await zh.ev("navigator.languages.join()"));
await zh.width(1280);
await zh.open("index.html");
check('zh: index.html is <html lang="zh-Hans">', await zh.ev("document.documentElement.lang") === "zh-Hans");
check("zh: the header in Chinese", await zh.ev(text('nav a[href="server.html"]')) === "获取服务器" && await zh.ev(text('nav a[href="safety.html"]')) === "安全与隧道"
  && await zh.ev("document.getElementById('lang').getAttribute('aria-label')") === "语言");
check("zh: the tagline, the safety notice and the form in Chinese",
  han.test(await zh.ev(text(".tagline"))) && han.test(await zh.ev(text("#route p"))) && await zh.ev(text("#hostLabel")) === "服务器"
  && await zh.ev(text("label.field span")) === "名称" && await zh.ev(text("#sessionPanel > summary span")) === "会话设置",
  await zh.ev(text(".tagline")));
check("zh: the settings' summary and hints in Chinese", await zh.ev(text("#sessionSummary")) === "推荐" && han.test(await zh.ev(text("#codecHint")))
  && han.test(await zh.ev(text("#hotkeyHint"))), `${await zh.ev(text("#sessionSummary"))} / ${await zh.ev(text("#hotkeyHint"))}`);
check("zh: the toolbar and About in Chinese", await zh.ev(text("#tbFs")) === "全屏" && await zh.ev(text("#tbQuit")) === "断开连接"
  && await zh.ev(text("#aboutPanel summary")) === "关于本客户端"
  && await zh.ev("[...document.querySelectorAll('#aboutTable tr')].map((r) => r.cells[0].textContent).includes('版本')"));
check("zh: the slogan's Chinese line first, the English one smaller and marked English",
  await zh.ev(text(".mascot-slogan span")) === "你在这里，也在云端：" && await zh.ev(text(".mascot-slogan .alt")) === "You here, you in the cloud: one desktop."
  && await zh.ev("document.querySelector('.mascot-slogan .alt').lang") === "en");
// what stays English: the commands, the options sent to FreeRDP, the product names
// a new host goes to FreeRDP's server by WebTransport (20261212): its address placeholder, no SSH line
check("zh: the route's address and the options preview stay as they are", await zh.ev(text("#hopEnd")) === "rdp-server:3388" && await zh.ev("document.getElementById('routeSsh').hidden")
  && !han.test(await zh.ev(text("#preview"))));
await zh.screenshot("i18n-index-wide.png");

// the Language select: English at once (as a page loaded in English), Chinese again
await zh.ev("(() => { const s = document.getElementById('lang'); s.value = 'en'; s.dispatchEvent(new Event('change')); return true; })()"); await sleep(300);
const switched = await zh.ev(pageText);
const diff = switched.split("\n").filter((l, i) => l !== english["index.html"].split("\n")[i]);
check("zh → English: <html lang=\"en\">, saved, and the page reads as one loaded in English",
  await zh.ev("document.documentElement.lang") === "en" && await zh.ev("localStorage.getItem('freerdp-web-lang')") === "en" && !diff.length,
  diff.slice(0, 3).join(" | "));
check("zh → English: every marked element as written", await zh.ev(asWritten) === "same");
await zh.ev("(() => { const s = document.getElementById('lang'); s.value = 'zh'; s.dispatchEvent(new Event('change')); return true; })()"); await sleep(300);
check("English → 中文: Chinese again", await zh.ev("document.documentElement.lang") === "zh-Hans" && await zh.ev(text("#hostLabel")) === "服务器"
  && await zh.ev(text("#sessionSummary")) === "推荐");
await zh.ev("(() => { const s = document.getElementById('lang'); s.value = 'en'; s.dispatchEvent(new Event('change')); return true; })()");
await zh.open("index.html");
check("a saved choice wins over the browser's language: English after a reload", await zh.ev("document.documentElement.lang") === "en"
  && await zh.ev(text('nav a[href="server.html"]')) === "Get a server");
await zh.ev("localStorage.setItem('freerdp-web-lang', 'auto'), true");

// server.html: the page's words in Chinese, install.json's as written
await zh.open("server.html");
const kit = await zh.ev("document.getElementById('kit').textContent") || "";
check("zh: server.html is <html lang=\"zh-Hans\"> with a Chinese title", await zh.ev("document.documentElement.lang") === "zh-Hans"
  && await zh.ev("document.title") === "获取服务器 · FreeRDP Web" && await zh.ev(text("h1")) === "获取服务器");
check("zh: the cards' headings and labels in Chinese, the sessions and commands as install.json has them",
  [I.ZH["srv.shadowName"], "启动服务", "全部文件及校验和："].every((s) => kit.includes(s)) && kit.includes("Wayland: GNOME, KDE Plasma, sway")
  && await zh.ev("[...document.querySelectorAll('#kit .copyable button')].every((b) => b.textContent === '复制')"), kit.split("\n").slice(0, 4).join(" | "));
check("zh: rdp-kit-server first, in Chinese; the lead's release-kit link keeps its own words (srv.kit, not srv.kitEasy)",
  await zh.ev(text("#linux-kit")) === "最简单的方式：rdp-kit-server" && await zh.ev(text("#linux-steps")) === "或者一步一步来"
  && await zh.ev(text('a[data-i18n="srv.kit"]')) === "发布工具包");
await zh.screenshot("i18n-server-wide.png");
await zh.ev("(() => { const s = document.getElementById('lang'); s.value = 'en'; s.dispatchEvent(new Event('change')); return true; })()"); await sleep(300);
const kitEn = await zh.ev("document.getElementById('kit').textContent") || "";
check("server.html, switched to English: the cards in English", kitEn.includes("FreeRDP's shadow server") && kitEn.includes("All files and checksums: ") && !han.test(kitEn));
await zh.ev("localStorage.setItem('freerdp-web-lang', 'auto'), true");
await zh.open("server.html", null);
check("zh: without install.json, the one line to the kit's latest release in Chinese", await zh.ev(text("#kitFallback a")) === "发布工具包的最新版本");

// client.html: its two parts and the clients' labels in Chinese, the uvx command as it is
await zh.open("client.html");
const native = await zh.ev("document.getElementById('native').innerText") || "";
check("zh: client.html with a Chinese title, its two parts in Chinese", await zh.ev("document.title") === "获取客户端 · FreeRDP Web"
  && JSON.stringify(await zh.ev("[...document.querySelectorAll('main h2')].map((h) => h.textContent)")) === JSON.stringify(["在浏览器里", "原生客户端"]));
check("zh: the clients' labels in Chinese, the uvx command as it is", ["平台", "文件", "RDP Kit Client：连接窗口", "全部文件及校验和："].every((s) => native.includes(s))
  && native.includes("uvx rdp-kit-client"), native.split("\n").slice(0, 3).join(" | "));

// every page at phone width, in Chinese
await zh.width(390);
for (const page of PAGES) {
  await zh.open(page);
  const w = await zh.ev("document.documentElement.scrollWidth");
  check(`zh: ${page} in Chinese fits 390 px`, w <= 390 && await zh.ev("document.documentElement.lang") === "zh-Hans", `${w} px`);
  if (page === "index.html") await zh.screenshot("i18n-index-phone.png");
  if (page === "server.html") await zh.screenshot("i18n-server-phone.png");
}
await zh.open("release-notes.html");
check("zh: release-notes.html says, in Chinese, that its entries are English", await zh.ev("!document.querySelector('[data-i18n=\"notes.english\"]').hidden"));
await zh.open("story.html");
check("zh: story.html shows the Chinese article alone, its title in Chinese", await zh.ev(storyShown) === "zh" && await zh.ev("document.title") === I.ZH["story.pageTitle"], await zh.ev(storyShown));
await zh.ev("(() => { const s = document.getElementById('lang'); s.value = 'en'; s.dispatchEvent(new Event('change')); return true; })()"); await sleep(300);
check("story.html, switched to English: the English article alone", await zh.ev(storyShown) === "en" && await zh.ev("document.title") === "How we got here · FreeRDP Web", await zh.ev(storyShown));
await zh.ev("(() => { const s = document.getElementById('lang'); s.value = 'zh'; s.dispatchEvent(new Event('change')); return true; })()"); await sleep(300);
check("story.html, and back: the Chinese article alone", await zh.ev(storyShown) === "zh", await zh.ev(storyShown));
await zh.ev("localStorage.setItem('freerdp-web-lang', 'auto'), true");
zh.close();

// ---- Japanese and French: what a browser that asks for ja-JP or fr-FR shows
for (const [asks, code, table] of [["ja-JP", "ja", I.JA], ["fr-FR", "fr", I.FR]]) {
  const b = await browser(asks);
  await b.width(1280);
  await b.open("index.html");
  check(`${code}: index.html is <html lang="${code}">, the menu on Auto`, await b.ev("document.documentElement.lang") === code
    && await b.ev("document.getElementById('lang').value") === "auto");
  check(`${code}: the header, the safety notice and the form in ${code}`, await b.ev(text('nav a[href="server.html"]')) === table["nav.server"]
    && await b.ev(text("#route b")) === table["route.duty"] && await b.ev(text("#route p span")) === table["route.notice2"]
    && await b.ev(text("#hostLabel")) === table["form.server"] && await b.ev(text("#sessionPanel > summary span")) === table["set.title"],
    await b.ev(text("#route p")));
  await b.screenshot(`i18n-index-${code}-wide.png`);
  await b.ev("(() => { const s = document.getElementById('lang'); s.value = 'en'; s.dispatchEvent(new Event('change')); return true; })()"); await sleep(300);
  check(`${code} → English: every marked element as written`, await b.ev("document.documentElement.lang") === "en" && await b.ev(asWritten) === "same");
  await b.ev(`(() => { const s = document.getElementById('lang'); s.value = '${code}'; s.dispatchEvent(new Event('change')); return true; })()`); await sleep(300);
  check(`English → ${code} again`, await b.ev("document.documentElement.lang") === code && await b.ev(text('nav a[href="server.html"]')) === table["nav.server"]);
  await b.ev("localStorage.setItem('freerdp-web-lang', 'auto'), true");
  await b.open("server.html");
  const kit = await b.ev("document.getElementById('kit').textContent") || "";
  check(`${code}: server.html's title, the macOS host and its permissions in ${code}, the commands as they are`,
    await b.ev("document.title") === table["srv.pageTitle"] && [table["srv.shadowName"], table["srv.macShadow"], table["srv.macRemove"]].every((s) => kit.includes(s))
    && kit.includes("launchctl kickstart -k gui/$(id -u)/org.freerdp.shadow")
    && await b.ev("[...document.querySelectorAll('#kit .copyable button')].every((x) => x.textContent === " + JSON.stringify(table["copy"]) + ")"));
  await b.screenshot(`i18n-server-${code}-wide.png`);
  await b.width(390);
  for (const page of PAGES) {
    await b.open(page);
    const w = await b.ev("document.documentElement.scrollWidth");
    check(`${code}: ${page} fits 390 px`, w <= 390 && await b.ev("document.documentElement.lang") === code, `${w} px`);
    if (page === "index.html") await b.screenshot(`i18n-index-${code}-phone.png`);
  }
  await b.open("release-notes.html");
  check(`${code}: release-notes.html says that its entries are English`, await b.ev("!document.querySelector('[data-i18n=\"notes.english\"]').hidden"));
  await b.open("story.html");
  check(`${code}: story.html shows the ${code} article alone`, await b.ev(storyShown) === code && await b.ev("document.title") === table["story.pageTitle"], await b.ev(storyShown));
  b.close();
}

check("no page errors", !logs.some((l) => l.includes("EXCEPTION")), logs.filter((l) => l.includes("EXCEPTION")).join("; "));
writeFileSync(join(out, "i18n.log"), logs.join("\n") + "\n");
console.log(`${fails ? "FAILED" : "PASSED"}: screenshots and log in ${out}`);
process.exit(fails ? 1 : 0);
