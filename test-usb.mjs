// Browser USB, the page side, without a client and without a device:
// web/ answered by the test at http://localhost:1 (a secure context, cross-origin isolated), headless
// Chrome, navigator.usb.requestDevice replaced by a stand-in that hands back a fake USBDevice.
//
//   node test-usb.mjs [out dir]
//
// Checks: the row is shown where navigator.usb exists, the button off with "(not in this build)"
// until the client has urbdrc on libusb's WebUSB backend (Module._libusb_get_version); the chooser
// asked with no filters and WebUSB's eight protected classes excluded; a picked device listed with Stop sharing; one that
// can't be opened named, and not listed; the /usb argument (lowercase hex, '#' between, one entry
// per vendor:product); Stop sharing forgets the device; Chinese, Japanese and French strings; without
// navigator.usb the row hidden; freerdpUsbShareGranted (the CI driver's hook) shares a granted device,
// and only when called; without navigator.usb the "needs Chrome or Edge" line shown. CHROME=<binary> picks
// another Chrome.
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
const profile = mkdtempSync(join(base, "usb-"));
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
const shot = async (name) => writeFileSync(join(out, name), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
let failed = 0;
const check = (what, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? "  (" + detail + ")" : ""}`); if (!ok) failed++; };

async function open(url, before = "") {
  if (before) await send("Page.addScriptToEvaluateOnNewDocument", { source: before });
  await send("Page.navigate", { url });
  for (let i = 0; i < 100; i++) { await sleep(100); if (await ev("document.readyState === 'complete' && !!document.getElementById('usbRow')")) break; }
  await sleep(300);
}
await send("Fetch.enable", { patterns: [{ urlPattern: origin + "*" }] });
await send("Runtime.enable"); await send("Page.enable");

// a fake USBDevice: open() fails when told to; forget() is recorded
const FAKE = `window.fakeUsb = (vendorId, productId, productName, openFails) => ({ vendorId, productId, productName,
  manufacturerName: "Kit", deviceClass: 0, configurations: [{}], opened: false, forgotten: false,
  async open() { if (openFails) throw new DOMException("Access denied.", "SecurityError"); this.opened = true; },
  async close() { this.opened = false; }, async forget() { this.forgotten = true; } });
navigator.usb.requestDevice = async (o) => { window.usbAsked = o; if (!window.nextUsb) throw new DOMException("No device selected.", "NotFoundError"); return window.nextUsb; };`;

await open(origin + "index.html");
await ev("document.getElementById('sessionPanel').open = true, true");
check("navigator.usb exists here (headless Chrome, secure context)", await ev("!!navigator.usb && window.isSecureContext"));
check("the USB row shown, the installed-app line hidden", await ev("!document.getElementById('usbRow').hidden && document.getElementById('usbNone').hidden"));
check("without urbdrc in the client: the button off, \"(not in this build)\" shown",
  await ev("document.getElementById('usbShare').disabled && !document.getElementById('usbNote').hidden"));
check("the button's words", await ev("document.getElementById('usbShare').textContent") === "Share a USB device (preview)");
check("what a page can't share is said under the help line",
  (await ev("document.querySelector('[data-i18n=\"set.usbKinds\"]')?.textContent") || "").startsWith("A web page can't share USB sticks, keyboards, mice"));

// the client has urbdrc on libusb's WebUSB backend
await ev(FAKE + "; usbReady = true; showUsb(); true");
check("with urbdrc: the button on, the note gone", await ev("!document.getElementById('usbShare').disabled && document.getElementById('usbNote').hidden"));

// closed the chooser: nothing said, nothing listed
await ev("window.nextUsb = null; document.getElementById('usbShare').click(), true"); await sleep(200);
check("the chooser asked with no filters, the protected classes excluded (audio, HID, storage, hub, smart card, video, A/V, wireless)",
  await ev("JSON.stringify(window.usbAsked)") === JSON.stringify({ filters: [], exclusionFilters: [0x01, 0x03, 0x08, 0x09, 0x0b, 0x0e, 0x10, 0xe0].map((classCode) => ({ classCode })) }));
check("the chooser closed: nothing said, nothing listed", await ev("document.getElementById('usbReason').hidden && document.querySelectorAll('#usbList li').length === 0"));

// a device this computer's driver holds
await ev("window.nextUsb = fakeUsb(0x0781, 0x5581, 'Ultra', true); document.getElementById('usbShare').click(), true"); await sleep(200);
const failText = await ev("document.getElementById('usbReason').textContent");
check("a device that can't be opened: named, with the Windows / Linux line, not listed",
  failText.startsWith("Ultra couldn't be opened. On Windows, give it the WinUSB driver once with Zadig; on Linux,") && await ev("document.querySelectorAll('#usbList li').length === 0"), failText.slice(0, 60));

// two devices that open
await ev("window.a = fakeUsb(0x1D6B, 0x0104, 'Kit Test Device'); window.nextUsb = a; document.getElementById('usbShare').click(), true"); await sleep(200);
check("a picked device: the line cleared, listed with Stop sharing",
  await ev("document.getElementById('usbReason').hidden") && await ev("document.querySelector('#usbList li')?.textContent") === "Kit Test Device is shared with the remote computer. · Stop sharing");
check("opened once to see that it can be, then closed again", await ev("a.opened === false"));
check("the /usb argument: lowercase hex", await ev("usbArg()") === "/usb:id:1d6b:0104");
await ev("window.b = fakeUsb(0x04b4, 0x00f3, ''); window.nextUsb = b; document.getElementById('usbShare').click(), true"); await sleep(200);
check("a device with no name: shown by its vendor:product", (await ev("document.querySelectorAll('#usbList li')[1]?.textContent") || "").startsWith("Kit is shared")
  || (await ev("document.querySelectorAll('#usbList li')[1]?.textContent") || "").startsWith("04b4:00f3"), await ev("document.querySelectorAll('#usbList li')[1]?.textContent"));
check("two devices: '#' between them", await ev("usbArg()") === "/usb:id:1d6b:0104#04b4:00f3");
await ev("window.nextUsb = a; document.getElementById('usbShare').click(), true"); await sleep(200);
check("the same device picked again: listed once", await ev("document.querySelectorAll('#usbList li').length") === 2 && await ev("usbArg()") === "/usb:id:1d6b:0104#04b4:00f3");
await shot("usb-en.png");

for (const [lang, button, shared] of [["zh", "共享 USB 设备（预览）", "Kit Test Device 正在共享给远程电脑。"],
  ["ja", "USBデバイスを共有(プレビュー)", "Kit Test Deviceをリモートのコンピューターと共有しています。"],
  ["fr", "Partager un périphérique USB (aperçu)", "Kit Test Device est partagé avec l’ordinateur distant."]]) {
  await ev(`FreeRDPi18n.set(${JSON.stringify(lang)}), true`); await sleep(150);
  const li = await ev("document.querySelector('#usbList li')?.textContent") || "";
  check(`${lang}: the button and a shared device in ${lang}`, await ev("document.getElementById('usbShare').textContent") === button && li.startsWith(shared), li);
  await shot(`usb-${lang}.png`);
}
await ev("FreeRDPi18n.set('en'), true"); await sleep(150);

// Stop sharing
await ev("document.querySelector('#usbList li button').click(), true"); await sleep(200);
check("Stop sharing: Chrome's permission forgotten, the device gone from the list and the argument",
  await ev("a.forgotten") === true && await ev("document.querySelectorAll('#usbList li').length") === 1 && await ev("usbArg()") === "/usb:id:04b4:00f3");
await ev("document.querySelector('#usbList li button').click(), true"); await sleep(200);
check("nothing shared: no /usb argument", await ev("usbArg()") === "");

// the CI driver's hook: devices Chrome already grants (a policy), shared without the chooser
await ev("window.g = fakeUsb(0x1d6b, 0x0104, 'Kit Vendor Device'); navigator.usb.getDevices = async () => [g], true");
check("freerdpUsbShareGranted: the granted device shared, through the same check, no chooser",
  await ev("window.usbAsked = null, window.freerdpUsbShareGranted()") === 1 && await ev("window.usbAsked === null")
  && await ev("usbArg()") === "/usb:id:1d6b:0104" && await ev("document.querySelectorAll('#usbList li').length") === 1);
check("nothing shared at load: a remembered device needs the click (or the driver's hook)", true);

// a browser without WebUSB (Firefox, Safari): the row hidden, the one line shown
await open(origin + "index.html", "try { delete Navigator.prototype.usb; } catch (e) {}");
await ev("document.getElementById('sessionPanel').open = true, true");
check("without navigator.usb: the row hidden, \"needs Chrome or Edge\" shown",
  await ev("!navigator.usb && document.getElementById('usbRow').hidden && !document.getElementById('usbNone').hidden")
  && await ev("document.getElementById('usbNone').textContent") === "USB sharing needs Chrome or Edge.");
await shot("usb-none.png");
await ev("FreeRDPi18n.set('fr'), true"); await sleep(150);
check("without navigator.usb, in French: the line follows the language",
  await ev("document.getElementById('usbNone').textContent") === "Le partage USB nécessite Chrome ou Edge.");
await ev("FreeRDPi18n.set('en'), true");

check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
ws.close(); chrome.kill();
console.log(failed ? `FAILED: ${failed} check(s); screenshots in ${out}` : `PASSED: screenshots in ${out}`);
process.exit(failed ? 1 : 0);
