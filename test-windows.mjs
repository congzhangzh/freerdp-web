// W4, a browser window per server screen, the page side, without a client or a server: the page is
// put in its session state by hand (as test-fill.mjs), the server's screens and this computer's are
// set by hand (?serverscreens=, ?screens=), so no Window Management prompt is involved.
//
//   node test-windows.mjs <site dir>        e.g. dist/site, or web
//
// BROWSERS="chromium firefox" (the default); PLAYWRIGHT=<its package dir> when it is not installed here.
// Chromium: three server screens (1280x800, 1024x768, 800x600 side by side) and two of this computer's;
// A window per screen opens server screen 2 on this computer's other screen (filling it) and, on
// Next screen, server screen 3 as a window of its shape on this one: 2 windows, 2 sizes; each shows
// its own part of the picture; a click in one lands on its screen's part of the page's canvas;
// One screen closes them; All screens (the code it shares) as before. Firefox (no Window Management API): Server screens ▾ says why instead of
// the entry, in English and French.
//
// What this can't prove (a by-hand check on a computer with two monitors): the real permission
// prompt, a window really landing on another monitor at the size asked (headless browsers keep
// their own window sizes), one window per click as a person meets it, and full screen there.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const site = resolve(process.argv[2] || "dist/site"), port = 8271;
const require = createRequire(import.meta.url);
const pw = require(process.env.PLAYWRIGHT || "playwright");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`); if (!ok) fails++; };

if (await fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false)) { console.log(`FAIL  port ${port} is in use`); process.exit(1); }
const server = spawn("python3", [new URL("serve.py", import.meta.url).pathname, String(port), site], { stdio: "ignore" });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { server.kill(); process.exit(1); });
process.on("exit", () => server.kill());
for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${port}/index.html`).then(() => true, () => false)); i++) await sleep(100);

const SERVER = "1280x800+0+0,1024x768+1280+0,800x600+2304+0", LOCAL = "1920x1080+0+0,1280x1024+1920+0";
const BOTH = "1: 1280x800 at 0,0 (primary, shared); 2: 1024x768 at 1280,0 (shared)";
async function open(page, query) {
  await page.goto(`http://127.0.0.1:${port}/index.html${query}`);
  for (let i = 0; i < 50 && !(await page.evaluate(() => !!window.freerdpWeb?.windowPerScreen).catch(() => false)); i++) await sleep(100);
  await page.evaluate(() => {
    document.body.classList.add("session");   // the session's layout, by hand
    window.__opened = [];
    const open = window.open.bind(window);
    window.open = (url, name, features) => { window.__opened.push({ url, features }); return open(url, name, features); };
    window.__hits = [];
    document.getElementById("canvas").addEventListener("pointerdown", (e) => window.__hits.push([e.clientX, e.clientY]));
  });
}
const features = (f) => Object.fromEntries(f.split(",").filter((x) => x.includes("=")).map((x) => x.split("=")).map(([k, v]) => [k, +v]));
const menuText = (page) => page.evaluate(() => [...document.querySelectorAll("#serverScreensMenu > *")].filter((e) => !e.hidden).map((e) => e.textContent).join(" | "));

for (const which of (process.env.BROWSERS || "chromium firefox").split(/\s+/).filter(Boolean)) {
  const chrome = process.env.CHROME || (existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined);
  const browser = await pw[which].launch(which === "chromium" && chrome ? { executablePath: chrome } : {});
  console.log(`browser: ${which} ${browser.version()}`);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));

  if (which === "chromium") {
    // the entry is there where the API is
    await open(page, "");
    await page.evaluate((s) => renderServerScreensMenu(FreeRDPAbilities.parseScreens(s)), BOTH);
    check("chromium: Server screens ▾ has the entry", /☐ A window per screen/.test(await menuText(page)), await menuText(page));

    await open(page, `?serverscreens=${SERVER}&screens=${LOCAL}`);
    const first = page.waitForEvent("popup");
    await page.evaluate(() => window.freerdpWeb.windowPerScreen());
    const w2 = await first;
    await sleep(500);
    const nextLabel = await page.evaluate(() => document.getElementById("tbScreens").textContent);
    check("the first click: one window, then the toolbar says Next screen", nextLabel === "Next screen", nextLabel);
    const second = page.waitForEvent("popup");
    await page.click("#tbScreens");
    const w3 = await second;
    await sleep(800);
    const opened = await page.evaluate(() => window.__opened);
    check("2 windows: server screens 2 and 3", opened.length === 2 && /screen\.html#1$/.test(opened[0].url) && /screen\.html#2$/.test(opened[1].url), JSON.stringify(opened.map((o) => o.url)));
    const f2 = features(opened[0].features), f3 = features(opened[1].features);
    check("server screen 2 asked for on this computer's other screen, filling it", f2.left === 1920 && f2.top === 0 && f2.width === 1280 && f2.height === 1024, opened[0].features);
    check("server screen 3 asked for as a window of its shape (4:3) on this one, inside it",
      Math.abs(f3.width / f3.height - 4 / 3) < 0.01 && f3.left >= 0 && f3.top >= 0 && f3.left + f3.width <= 1920 && f3.top + f3.height <= 1080, opened[1].features);
    check("2 sizes", f2.width !== f3.width && f2.height !== f3.height, `${f2.width}x${f2.height}, ${f3.width}x${f3.height}`);
    const views = await page.evaluate(() => [1, 2].map((n) => { const { canvas, stream, ...v } = window.freerdpScreens.view(n) ?? {}; return v; }));
    const cw = await page.evaluate(() => [document.getElementById("canvas").width, document.getElementById("canvas").height]);
    const k = cw[0] / 3104;   // the canvas spans the server's picture, 3104 x 800
    check("each window shows its own server screen's part of the picture",
      views[0].label === "2: 1024 × 768" && Math.abs(views[0].sx - 1280 * k) <= 2 && Math.abs(views[0].sw - 1024 * k) <= 2 && Math.abs(views[0].sh - 768 * cw[1] / 800) <= 2 &&
      views[1].label === "3: 800 × 600" && Math.abs(views[1].sx - 2304 * k) <= 2 && Math.abs(views[1].sw - 800 * k) <= 2, JSON.stringify({ cw, views }));
    const g = await page.evaluate(() => { const r = document.getElementById("canvas").getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); });
    check("the page shows server screen 1: it fills the window's height, the rest beyond its right edge",
      g[1] === 0 && Math.abs(g[3] - 800) <= 1 && Math.abs(g[2] - 3104) <= 2 && g[0] === 0, JSON.stringify(g));
    const titles = [await w2.title(), await w3.title()];
    check("the windows' titles name their screens", titles[0] === "FreeRDP Web: 2: 1024 × 768" && titles[1] === "FreeRDP Web: 3: 800 × 600", titles.join(" / "));
    // a click in the middle of window 2 reaches the middle of server screen 2 on the page's canvas
    await page.evaluate(() => window.freerdpScreens.input(1, "mousedown", { fx: 0.5, fy: 0.5, button: 0, buttons: 1 }));
    const hit = (await page.evaluate(() => window.__hits)).at(-1) ?? [];
    check("a click in window 2 lands on server screen 2's middle", Math.abs(hit[0] - (1280 + 512)) <= 2 && Math.abs(hit[1] - 384) <= 2, JSON.stringify(hit));
    await page.click("#tbScreens");   // One screen
    await sleep(800);
    check("One screen closes the windows and gives the page its canvas back",
      w2.isClosed() && w3.isClosed() && !(await page.evaluate(() => document.body.classList.contains("multi"))));
    // All screens, the code W4 shares, unchanged: this computer's two screens, the desktop spans them
    await open(page, `?screens=${LOCAL}`);
    const third = page.waitForEvent("popup");
    await page.evaluate(() => document.querySelector('#screensMenu [data-mode="separate"]').click());
    const w = await third;
    await sleep(800);
    const all = await page.evaluate(() => ({ opened: window.__opened, multi: document.body.classList.contains("multi"),
      css: ["--mleft", "--mtop", "--mwidth", "--mheight"].map((k) => document.documentElement.style.getPropertyValue(k)), mon: screensMonitors()?.length }));
    check("All screens as before: a window filling the other screen, the desktop 3200 x 1080 from this one, two monitors",
      /screen\.html#1$/.test(all.opened[0]?.url) && all.opened[0].features === "popup,left=1920,top=0,width=1280,height=1024" && all.multi &&
      all.css.join() === "0px,0px,3200px,1080px" && all.mon === 2, JSON.stringify(all));
    await page.click("#tbScreens");
    await sleep(500);
    check("All screens: One screen closes it", w.isClosed());
  } else {
    // no Window Management API: the sentence where the entry would be
    await open(page, "");
    await page.evaluate((s) => { document.getElementById("serverScreensMenu").hidden = false; renderServerScreensMenu(FreeRDPAbilities.parseScreens(s)); }, BOTH);
    let m = await menuText(page);
    check(`${which}: no entry, the sentence`, !/☐ A window per screen/.test(m) && m.includes("A window per screen needs Chrome or Edge; here the picked screens are shown together."), m);
    await page.evaluate((s) => { FreeRDPi18n.set("fr"); renderServerScreensMenu(FreeRDPAbilities.parseScreens(s)); }, BOTH);
    m = await menuText(page);
    check(`${which}: in French`, m.includes("Une fenêtre par écran demande Chrome ou Edge ; ici, les écrans choisis sont affichés ensemble."), m);
  }
  check(`${which}: no page errors`, errors.length === 0, errors.slice(0, 3).join(" | "));
  await browser.close();
}
console.log(fails ? `FAILED: ${fails} check(s)` : "PASSED");
process.exit(fails ? 1 : 0);
