// Devices on the session's toolbar, the page side: sound, microphone and cameras switched in a session,
// with Chrome's fake devices and a stand-in for the client that opens and closes them as the real one
// does when the remote computer records. No server.
//
//   node test-devices.mjs [out dir]
//
// Checks: the rows and what the client is told; microphone and camera ten times on and off, every track
// ended at once; the dots, also while the toolbar is hidden; a camera plugged in is offered (Use, Not now,
// gone after 8 s), never taken; pulled out and plugged in again; a refusal is one line, the switch stays off;
// the host keeps the choices; a client or server that can't: "From the next connection"; a phone's width;
// Chinese, Japanese and French. CHROME=<binary> picks another Chrome.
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
const profile = mkdtempSync(join(base, "dev-"));
// a port of its own (0: Chrome picks one and writes it to DevToolsActivePort), and Chrome always
// stopped with the test: a Chrome left on a fixed port answered the next run and hung it
const chrome = spawn(process.env.CHROME || "google-chrome", ["--headless=new", "--remote-debugging-port=0",
  `--user-data-dir=${profile}`, "--no-first-run", "--window-size=1280,1000",
  "--password-store=basic",   // no waiting for a locked keyring
  "--use-fake-device-for-media-stream=device-count=3", "--use-fake-ui-for-media-stream", "about:blank"],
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
const shot = async (name) => writeFileSync(join(out, name), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
let failed = 0;
const check = (what, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? "  (" + detail + ")" : ""}`); if (!ok) failed++; };

async function open(url, before = "") {
  if (before) await send("Page.addScriptToEvaluateOnNewDocument", { source: before });
  await send("Page.navigate", { url });
  for (let i = 0; i < 100; i++) { await sleep(100); if (await ev("document.readyState === 'complete' && !!document.getElementById('tbDevices')")) break; }
  await sleep(300);
}
await send("Fetch.enable", { patterns: [{ urlPattern: origin + "*" }] });
await send("Runtime.enable"); await send("Page.enable");


// the browser's own calls, with devices the test can hide, a refusal, and every track ever opened
const BROWSER = `(() => { const md = navigator.mediaDevices, gum = md.getUserMedia.bind(md), en = md.enumerateDevices.bind(md);
  window.tracks = []; window.away = new Set(); window.refuse = false; window.asked = 0;
  md.getUserMedia = async (c) => { asked++; if (refuse) throw new DOMException("Permission denied", "NotAllowedError"); const s = await gum(c); tracks.push(...s.getTracks()); return s; };
  md.enumerateDevices = async () => (await en()).filter((d) => !away.has(d.label));
  window.live = (kind) => tracks.filter((t) => t.kind === kind && t.readyState === "live").length;
  window.plug = (label, there) => { there ? away.delete(label) : away.add(label); md.dispatchEvent(new Event("devicechange")); }; })()`;
// the client's part (sdl_web_devices.cpp, audin and rdpecam in the browser), the remote computer recording all the time
const CLIENT = `(() => { window.told = []; let mask = 0; const m = { freerdpAudin: {}, freerdpCamera: {}, _freerdp_web_devices_switch() {} };
  const say = (bit, on) => { mask = on ? mask | bit : mask & ~bit; DevicesUI.heard(window.liveMask ?? 7, mask); };
  m.ccall = (f, r, t, [kind, place, name, on]) => { told.push([kind, place, name, on]);
    if (kind === 0) return 1;
    const all = kind === 1 ? m.freerdpAudin : m.freerdpCamera, bit = kind === 1 ? 2 : 1 << (8 + place);
    if (on && !all[place]) { const st = all[place] = {};
      navigator.mediaDevices.getUserMedia(kind === 1 ? { audio: true } : { video: { deviceId: { exact: m.freerdpCameras[place].deviceId } } })
        .then((s) => { if (all[place] !== st) return s.getTracks().forEach((x) => x.stop()); st.stream = s; say(bit, true); }); }
    if (!on && all[place]) { delete all[place]; setTimeout(() => say(bit, false), 20); }
    return 1; };
  Module = m; return true; })()`;
const until = async (expression, ms = 5000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(50)) if (await ev(expression)) return true; return false; };
const press = (dev) => ev(`document.querySelector('#devicesMenu [data-dev="${dev}"]').click(); true`);
const rows = () => ev("[...document.querySelectorAll('#devicesMenu > *')].map((e) => e.textContent)");
const start = (args) => ev(`(async () => { document.body.classList.add("session"); window.told = []; ${CLIENT}; const id = HostsUI.selected;
  DevicesUI.start(${JSON.stringify(args)}, id, await cameraList(${args.includes("/dvc:rdpecam")})); DevicesUI.heard(window.liveMask ?? 7, 0);
  if (document.getElementById("devicesMenu").hidden) document.getElementById("tbDevices").click(); return true; })()`);
const session = (key) => ev(`FreeRDPOptions.normalize(HostsUI.host(HostsUI.selected).session).${key}`);

await open(origin + "index.html", BROWSER);
check("no session: no Devices button", await ev("document.getElementById('tbDevices').hidden"));
await start(["/sound"]);
let r = await rows();
check("the rows: sound on, microphone and cameras off", r[0] === "☑ Sound" && r[1] === "☐ Microphone" && r[2] === "☐ fake_device_0" && r[4] === "☐ fake_device_2", r.join(" | "));
check("nothing was opened and the browser asked nothing", await ev("tracks.length === 0 && asked === 0"));
for (const [dev, kind, dot] of [["1.0", "audio", "dev-mic"], ["2.0", "video", "dev-cam"]]) {
  let good = 0;
  for (let i = 0; i < 10; i++) {
    await press(dev); const on = await until(`live("${kind}") === 1 && document.body.classList.contains("${dot}")`);
    // off is off at once: read in the same breath as the press
    const off = await ev(`document.querySelector('#devicesMenu [data-dev="${dev}"]').click(), live("${kind}") === 0`);
    if (on && off && await until(`!document.body.classList.contains("${dot}")`)) good++;
  }
  check(`${kind}: ten times on and off, every track ended at once`, good === 10 && await ev("tracks.every((t) => t.readyState === 'ended')"), `${good} of 10, ${await ev("tracks.length")} tracks`);
}
await press("0.0");
check("sound off reaches the client and the host's settings", (await ev("JSON.stringify(told.at(-1))")) === '[0,0,"",0]' && await session("audio") === false);
await press("0.0");
await press("1.0"); await press("2.0"); await until("live('audio') && live('video')");
check("the host keeps them for the next connection", await session("mic") === true && await session("camera") === true && await session("camerasOff") === "fake_device_1\nfake_device_2", await session("camerasOff"));
await shot("devices-menu.png");
const color = (sel, side) => ev(`(() => { const c = getComputedStyle(document.querySelector("${sel}"), "::${side}"); return c.content === "none" ? "" : c.backgroundColor; })()`);
check("both dots on the button", await color("#tbDevices", "before") === "rgb(229, 72, 77)" && await color("#tbDevices", "after") === "rgb(48, 164, 108)");
await ev("document.getElementById('devicesMenu').hidden = true; document.body.classList.add('fill', 'tbhide'); true");
check("and at the top edge while the toolbar is hidden", await ev("getComputedStyle(document.getElementById('devMark')).display") === "block" && await color("#devMark", "after") !== "");
await shot("devices-hidden-bar.png");
await ev("document.body.classList.remove('fill', 'tbhide'); true");

const bar = () => ev("document.getElementById('devBar').hidden ? '' : document.getElementById('devText').textContent");
await ev("plug('fake_device_0', false); true");
check("pulled out: the server is told, the track is over", await until("live('video') === 0 && told.at(-1)[1] === 0 && told.at(-1)[3] === 0"));
await ev("plug('fake_device_0', true); true");
check("plugged in again: back by itself, no question", await until("live('video') === 1") && await bar() === "");
for (const [what, all, kind] of [["microphone", "freerdpAudin", "audio"], ["camera", "freerdpCamera", "video"]]) {
  await ev(`Module.${all}[0].stream.getTracks()[0].stop(); navigator.mediaDevices.dispatchEvent(new Event("devicechange")); true`);
  check(`${what} out and in again at once: opened anew`, await ev(`live("${kind}")`) === 0 && await until(`live("${kind}") === 1`));
}
// one that was never there: a new session without it
await ev("away.add('fake_device_2'); true"); await start(["/sound", "/dvc:rdpecam"]);
check("a new session: the old one's tracks are over, its cameras as the host keeps them", await until("live('audio') === 0 && live('video') === 1"));
let n = await ev("told.length"); await ev("plug('fake_device_2', true); true");
check("a camera plugged in is offered", await until("!document.getElementById('devBar').hidden"), await bar());
await shot("devices-offer.png");
check("and not taken", await ev("told.length") === n && await ev("live('video')") === 1);
await ev("document.getElementById('devLater').click(); true");
check("Not now: it stays off, the host's other camera on", await bar() === "" && await ev("live('video')") === 1 && await session("camera") === true && (await session("camerasOff")).includes("fake_device_2"));
await ev("away.add('fake_device_2'); true"); await start(["/dvc:rdpecam"]); await ev("plug('fake_device_2', true); true"); await until("!document.getElementById('devBar').hidden");
await ev("document.getElementById('devUse').click(); true");
check("Use: it is on, and kept", await until("live('video') === 2") && !(await session("camerasOff")).includes("fake_device_2"));
await ev("away.add('fake_device_1'); true"); await start(["/dvc:rdpecam"]); await ev("plug('fake_device_1', true); true"); await until("!document.getElementById('devBar').hidden");
await sleep(8300); check("no answer: the question goes after 8 s", await bar() === "");

// the user's no (the stand-in for the browser's question: its state then isn't "granted")
await ev("refuse = true; navigator.permissions.query = async () => ({ state: 'denied' }); true"); await start([]);
await press("1.0"); await sleep(200); r = await rows();
check("a refusal: one line, the switch stays off", r[1] === "☐ Microphone" && r.filter((x) => x === "The browser refused the microphone; it stays off").length === 1, r.at(-1));
await ev("document.getElementById('tbDevices').click(); document.getElementById('tbDevices').click(); true"); r = await rows();
check("and not said again", !r.some((x) => /refused/.test(x)));
await ev("refuse = false; window.liveMask = 1; true"); await start([]); r = await rows();
check("a server that can't switch them now: from the next connection", r[1].includes("From the next connection") && !r[0].includes("From the next connection"), r[1]);
await ev("window.liveMask = 7; true");
for (const [lang, word, next] of [["zh", "麦克风", "声音"], ["ja", "マイク", "サウンド"], ["fr", "Microphone", "Son"]]) {
  await ev(`FreeRDPi18n.set("${lang}"); true`); await sleep(200); r = await rows();
  check(`${lang}: the menu's words`, r[0].includes(next) && r[1].includes(word), r.join(" | "));
}
await ev("FreeRDPi18n.set('en'); true");
await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await ev("document.getElementById('devicesMenu').hidden = true; document.getElementById('tbDevices').click(); true"); await sleep(200);
const fits = JSON.parse(await ev("JSON.stringify(['toolbar', 'devicesMenu'].map((id) => { const b = document.getElementById(id).getBoundingClientRect(); return [Math.round(b.left), Math.round(b.right)]; }))"));
check("a phone's width: toolbar and menu fit", fits.every(([a, b]) => a >= 0 && b <= 390), JSON.stringify(fits)); await shot("devices-phone.png");
await ev("DevicesUI.stop(); true");
check("the session is over: every track ended, the button and the dots gone", await ev("tracks.every((t) => t.readyState === 'ended') && document.getElementById('tbDevices').hidden && !document.body.matches('.dev-mic, .dev-cam')"));
check("no errors on the page", errors.length === 0, errors.join("; "));
chrome.kill(); await sleep(300);
process.exit(failed ? 1 : 0);
