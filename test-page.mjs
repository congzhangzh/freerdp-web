// The page with the real client, without any server: headless Chrome answers the page's
// requests itself (DevTools Fetch interception) from web/ and from a directory with a built
// client, with the COOP/COEP headers the client's threads need. Nothing listens anywhere;
// the connection attempt goes to a port where nothing listens and is expected to fail.
//
//   node test-page.mjs <dir with sdl-freerdp.js and sdl-freerdp.wasm> [out dir]
//
// e.g. the release kit's local build: node test-page.mjs ../rdp-release-kit/dist/wasm/web
// Checks: the client starts; the hosts (new, select, export encrypted, import); the session
// settings reach the client's command line, with the password masked in the log; the passkey
// vault switch; the mstsc shortcuts; no sideways scrolling at phone width. Screenshots go to the out dir (default out/). CHROME=<binary>
// picks another Chrome or Chromium.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";

const [runtimeArg, outArg] = process.argv.slice(2);
const runtimeDir = runtimeArg && resolve(runtimeArg);
if (!runtimeDir || !existsSync(join(runtimeDir, "sdl-freerdp.wasm"))) {
  console.error("usage: node test-page.mjs <dir with sdl-freerdp.js and sdl-freerdp.wasm> [out dir]"); process.exit(2);
}
const web = new URL("web/", import.meta.url).pathname;
const out = resolve(outArg || new URL("out/", import.meta.url).pathname);
mkdirSync(out, { recursive: true });
// short path: Chrome's singleton socket must fit the 107-char Unix socket limit
const base = new URL(".chrome/", import.meta.url).pathname;
mkdirSync(base, { recursive: true });
const profile = mkdtempSync(join(base, "page-"));
const port = 9400 + Math.floor(Math.random() * 500);
const chrome = spawn(process.env.CHROME || "google-chrome", ["--headless=new", `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, "--no-first-run", "--enable-unsafe-swiftshader", "about:blank"],
  { stdio: "ignore", env: { ...process.env, TMPDIR: base } });
chrome.on("exit", () => {   // remove the profile and Chrome's singleton-socket dir
  rmSync(profile, { recursive: true, force: true });
  for (const n of readdirSync(base)) if (n.startsWith("com.google.Chrome.")) rmSync(join(base, n), { recursive: true, force: true });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 150 && !target; i++) {
  await sleep(200);
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch {}
}
if (!target) { console.error("Chrome did not start"); chrome.kill(); process.exit(1); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const pending = new Map(); const logs = [];
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
// localhost is a secure context, so the page can be cross-origin isolated; port 1 has no server:
// every request is answered here, the page's files first, then the client's
const ORIGIN = "http://localhost:1";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".css": "text/css",
  ".png": "image/png", ".webmanifest": "application/manifest+json", ".md": "text/plain" };
function serve(m) {
  const path = decodeURIComponent(new URL(m.params.request.url).pathname).replace(/\/$/, "/index.html");
  const file = path.includes("..") ? null : [join(web, path), join(runtimeDir, path)].find((f) => existsSync(f));
  if (!file) return send("Fetch.fulfillRequest", { requestId: m.params.requestId, responseCode: 404, body: "" });
  send("Fetch.fulfillRequest", { requestId: m.params.requestId, responseCode: 200, body: readFileSync(file).toString("base64"),
    responseHeaders: [{ name: "Content-Type", value: TYPES[extname(file)] || "application/octet-stream" },
      { name: "Cross-Origin-Opener-Policy", value: "same-origin" }, { name: "Cross-Origin-Embedder-Policy", value: "require-corp" }] });
}
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result ?? m.error); pending.delete(m.id); }
  if (m.method === "Fetch.requestPaused") serve(m);
  if (m.method === "Runtime.consoleAPICalled") logs.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
  if (m.method === "Runtime.exceptionThrown") logs.push("EXCEPTION " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
});
const ev = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true }))?.result?.value;
const key = (type, k, code, vk, modifiers) => send("Input.dispatchKeyEvent", { type, key: k, code, windowsVirtualKeyCode: vk, modifiers });
async function screenshot(name) {
  const r = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  writeFileSync(join(out, name), Buffer.from(r.data, "base64"));
}
let fails = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`); if (!ok) fails++; };

await send("Fetch.enable", { patterns: [{ urlPattern: ORIGIN + "/*" }] });
// the headers above already isolate the page; keep its isolation service worker out, since
// requests a service worker makes are not this page's to intercept
await send("Network.enable"); await send("Network.setBypassServiceWorker", { bypass: true });
await send("Runtime.enable"); await send("Page.enable");

// phone width first: the form must not scroll sideways
await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
for (const page of ["index.html", "safety.html", "keyboard.html", "server.html", "client.html", "install.html", "release-notes.html", "story.html"]) {
  await send("Page.navigate", { url: `${ORIGIN}/${page}` }); await sleep(1000);
  const w = await ev("document.documentElement.scrollWidth");
  check(`${page} fits 390 px`, w <= 390, `${w} px`);
}
// the session's toolbar with all its buttons, Files too: it wraps inside a phone's width
await send("Page.navigate", { url: `${ORIGIN}/index.html` }); await sleep(1000);
const bar = await ev(`(() => { document.body.classList.add('session'); document.getElementById('tbFiles').hidden = false;
  const b = document.getElementById('toolbar'), r = b.getBoundingClientRect(), out = { left: r.left, right: r.right, height: r.height };
  document.body.classList.remove('session'); document.getElementById('tbFiles').hidden = true; return out; })()`);
check("the session's toolbar fits 390 px", bar.left >= 0 && bar.right <= 390 && bar.height > 0, JSON.stringify(bar));
await screenshot("page-phone.png");
await send("Emulation.clearDeviceMetricsOverride");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

await send("Page.navigate", { url: `${ORIGIN}/index.html` });
let ready = false;
for (let i = 0; i < 120 && !ready; i++) { await sleep(500); ready = await ev("document.getElementById('status')?.textContent === 'ready'"); }
// the splash: with demo media (the Pages build adds demo/), on a first visit, closed by Skip
// and not shown again; without media, never
const hasDemo = existsSync(join(runtimeDir, "demo", "demo.json"));
const splashShown = () => ev("!document.getElementById('splash').hidden");
if (hasDemo) {
  for (let i = 0; i < 20 && !await splashShown(); i++) await sleep(200);
  check("the splash shows the demo on a first visit", await splashShown()
    && await ev("document.querySelectorAll('#splashTabs [role=tab]').length") >= 2);
  await screenshot("page-splash.png");
  // Shadow first: where the site has a demo of FreeRDP's shadow server, the first tab is one
  const shadowIds = ["#web-soul", "#web-sesman-soul", "#windows-host", "#mac-host", "#linux-shadow-two-screens", "#windows-shadow-native-client"];
  const firstTabs = await ev("[...document.querySelectorAll('#splashTabs [role=tab]')].map(a => a.hash)");
  if (firstTabs.some((h) => shadowIds.includes(h)))
    check("Shadow first: the first demo is FreeRDP's shadow server", shadowIds.includes(firstTabs[0]), firstTabs.join(" "));
  await ev("document.getElementById('splashSkip').click(), true");
  check("Skip closes it, and the Demo link stays", !await splashShown() && await ev("!document.getElementById('demoOpen').hidden"));
  // each demo has an address: #intro the first, #<id> that one; the address bar follows the tabs
  // the row holds the open group's demos, and one without a video yet has no address: the first group with three is used
  const row = () => ev("[...document.querySelectorAll('#splashTabs [role=tab]')].map(a => a.hash)");
  let tabs = await row();
  const first = tabs[0];
  for (const h of await ev("[...document.querySelectorAll('#splashGroups [role=tab]')].map(a => a.hash)")) {
    if (tabs.slice(0, 3).filter(Boolean).length === 3) break;
    await ev(`location.hash = ${JSON.stringify(h)}, true`); await sleep(300); tabs = await row();
  }
  if (await splashShown()) await ev("document.getElementById('splashSkip').click(), true");
  const selected = () => ev("[...document.querySelectorAll('#splashTabs [role=tab]')].findIndex(a => a.getAttribute('aria-selected') === 'true')");
  await ev(`location.hash = ${JSON.stringify(tabs[1])}, true`); await sleep(300);
  check(`${tabs[1]} opens that demo`, await splashShown() && await selected() === 1 && await ev("location.hash") === tabs[1]);
  await ev("document.querySelectorAll('#splashTabs [role=tab]')[2].click(), true"); await sleep(300);
  check("a tab puts its demo's address in the address bar, with sound",
    await selected() === 2 && await ev("location.hash") === tabs[2] && await ev("!document.getElementById('splashVideo').muted"),
    `${await ev("location.hash")}, muted ${await ev("document.getElementById('splashVideo').muted")}`);
  await ev("document.getElementById('splashSkip').click(), true");
  check("closing drops the address", !await splashShown() && await ev("location.hash") === "");
  await ev("location.hash = '#intro', true"); await sleep(300);
  check("#intro opens the first demo", await splashShown() && await selected() === 0 && await ev("location.hash") === first);
  check("the demo's link is shown under it, as the address bar has it",
    await ev("document.getElementById('splashLink').href === location.href && document.getElementById('splashLink').textContent.endsWith(location.hash)"));
  // a demo's file name (its address before the kit's anchors) leads to it, under its lasting address
  // (the page orders the demos Shadow first, so the file is looked up by the tab's id, not by its place in demo.json)
  const file = await ev(`fetch('demo/demo.json').then(r => r.json()).then(d => d.videos.find(v => '#' + (v.id || v.src.replace(/^.*\\//, '').replace(/\\.[^.]*$/, '')) === ${JSON.stringify(tabs[2])})
    .src.replace(/^.*\\//, '').replace(/\\.[^.]*$/, ''))`);
  await ev(`location.hash = '#${file}', true`); await sleep(300);
  check(`#${file} leads to that demo, at ${tabs[2]}`, await selected() === 2 && await ev("location.hash") === tabs[2]);
  await ev("document.getElementById('splashSkip').click(), true");
  await ev("location.hash = '#no-such-demo', true"); await sleep(300);
  check("an anchor no demo has opens the first", await splashShown() && await selected() === 0 && await ev("location.hash") === first);
  await ev("document.getElementById('splashSkip').click(), true");
} else {
  await sleep(500);
  check("no splash without demo media", !await splashShown() && await ev("document.getElementById('demoOpen').hidden"));
}
check("the client starts", ready && await ev("crossOriginIsolated"),
  ready ? "" : `status "${await ev("document.getElementById('status').textContent")}", isolated ${await ev("crossOriginIsolated")}; ${logs.slice(-3).join(" | ")}`);
// About: what the client was built with, before any session (about.js); Info holds only the session's facts
const about = () => ev("JSON.stringify(Object.fromEntries([...document.querySelectorAll('#aboutTable tr')].map((r) => [r.cells[0].textContent, r.cells[1].textContent])))").then(JSON.parse);
const version = JSON.parse(readFileSync(join(web, ".well-known/manifest.webmanifest"), "utf8")).version;
const aboutRows = await about();
check("About, before a session: the version, the engine and the decoders", aboutRows.Version === `FreeRDP Web ${version}`
  && /^(JSPI|Asyncify)/.test(aboutRows.Engine) && /^WebCodecs \(browser\); fallback: dav1d/.test(aboutRows["AV1 decoder"]), JSON.stringify(aboutRows));
if (existsSync(join(runtimeDir, "MANIFEST")))
  check("About names FreeRDP and SDL from the client's MANIFEST", /\(commit [0-9a-f]{10}\)$/.test(aboutRows.FreeRDP ?? "") && !!aboutRows.SDL,
    `${aboutRows.FreeRDP} / ${aboutRows.SDL}`);
check("the session settings start as recommended", await ev("document.getElementById('sessionSummary').textContent") === "recommended");

// the hosts: one at first; a new one gets its own settings; the form follows the selection
const hosts = () => ev("[...document.querySelectorAll('#hostList .host')].map(b => b.querySelector('b').textContent + (b.getAttribute('aria-checked') === 'true' ? '*' : ''))");
check("one host at first, selected", JSON.stringify(await hosts()) === JSON.stringify(["My server*"]));
const type = (id, value) => ev(`(() => { const e = document.getElementById('${id}'); e.value = ${JSON.stringify(value)};
  e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
await type("user", "synthetic-user");
await ev("document.getElementById('hostNew').click(), true");
await type("hostName", "Lab"); await type("gateway", "127.0.0.1:13390"); await type("user", "lab-user");
check("New host: a second host, selected, named as typed", JSON.stringify(await hosts()) === JSON.stringify(["My server", "Lab*"]));
// what stands behind the gateway: FreeRDP's server (3388) at the start, xrdp (3389) when picked; clicked as a visitor does
const behind = (id) => ev(`document.getElementById('${id}').closest('label').click(), true`);
const box = () => ev(`(() => { const shown = (id) => document.getElementById(id).offsetParent !== null, text = (id) => document.getElementById(id).textContent;
  return { picked: document.querySelector('input[name=behind]:checked').value, end: text('hopEndName') + ' ' + text('hopEnd'), gateway: text('hopGateway'),
    lines: ['tunnelCmd', 'gatewayCmd', 'sshCmd'].filter(shown).map(text) }; })()`);
const OURS = (port) => ["ssh -N -L 13388:127.0.0.1:3388 user@server", `uvx websockify 127.0.0.1:${port} 127.0.0.1:13388`];
const XRDP = (port) => [`ssh -tt -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes -L 127.0.0.1:${port}:127.0.0.1:3390 user@server websockify 127.0.0.1:3390 127.0.0.1:3389`];
const isBox = async (picked, gatewayPort) => { const b = await box();
  return b && b.picked === picked && b.gateway === `127.0.0.1:${gatewayPort}` && b.end === (picked === "ours" ? "FreeRDP's server 127.0.0.1:3388" : "RDP server 127.0.0.1:3389")
    && JSON.stringify(b.lines) === JSON.stringify((picked === "ours" ? OURS : XRDP)(gatewayPort)); };
check("a host with a gateway: FreeRDP's server on 3388 first, its two lines, websockify on the gateway's port", await isBox("ours", 13390), JSON.stringify(await box()));
await type("gateway", "127.0.0.1:3390");
check("the same at the usual gateway port, 3390", await isBox("ours", 3390), JSON.stringify(await box()));
await type("gateway", "127.0.0.1:13390"); await behind("behindXrdp");
check("xrdp picked: its one line to 3389, on the gateway's port, and the route's last box", await isBox("xrdp", 13390), JSON.stringify(await box()));
check("the SSH line: local port from the gateway, websockify on the server's 3390, never the typed user",
  await ev("document.getElementById('sshCmd').textContent") === "ssh -tt -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes -L 127.0.0.1:13390:127.0.0.1:3390 user@server websockify 127.0.0.1:3390 127.0.0.1:3389");
check("the SSH line's hint says what to replace", await ev("document.querySelector('.cmd + .hint code').textContent") === "user@server");
await type("gateway", "127.0.0.1:3390");
check("xrdp at the usual gateway port: the line it always was", await isBox("xrdp", 3390), JSON.stringify(await box()));
await type("gateway", "127.0.0.1:13390");
check("the host bar shows the gateway, never a user", await (async () => { const bar = await ev("document.getElementById('hostList').textContent");
  return bar.includes("127.0.0.1:13390") && !/lab-user|synthetic-user/.test(bar); })());
await ev("document.querySelector('#hostList .host').click(), true");
check("selecting a host shows its own settings", await ev("document.getElementById('user').value") === "synthetic-user"
  && await ev("document.getElementById('server').value") === "" && await ev("document.getElementById('gateway').value") === "");

// his fault 3 (2026-12-12): FreeRDP's server is one address, port 3388 (TCP, UDP and QUIC), by WebTransport;
// 3390 and 3389 only on the xrdp path (the gateway in Advanced)
const routeText = () => ev("document.getElementById('route').innerText");
check("a new host: the route goes to FreeRDP's server on 3388 by WebTransport; no 3389, no 3390, no SSH line",
  /3388/.test(await routeText()) && !/3389|3390/.test(await routeText()) && await ev("document.getElementById('routeSsh').hidden")
  && await ev("document.getElementById('server').placeholder") === "rdp-server:3388"
  && await ev("document.getElementById('hostLabel').textContent") === "Server", await routeText());
check("the WebSocket gateway is in Advanced, named the xrdp way", await ev("!!document.querySelector('#advancedPanel #gateway')")
  && /xrdp/.test(await ev("document.getElementById('gateway').closest('label').textContent")));
const hint = (id) => ev(`document.getElementById('${id}').hidden ? "" : document.getElementById('${id}').textContent`);
await type("gateway", "192.0.2.4:3388");
const hint3388 = await hint("portHint");
check("3388 typed as the gateway: the hint says it is FreeRDP's server itself, never 'not a gateway'",
  /FreeRDP's server itself/.test(hint3388) && /Server above/.test(hint3388) && !/not a gateway/.test(hint3388), hint3388);
await type("gateway", "192.0.2.4:3389");
check("3389 typed as the gateway: an RDP port, and the hint names websockify's", /not a gateway/.test(await hint("portHint")) && /websockify's port/.test(await hint("portHint")), await hint("portHint"));
await type("gateway", ""); await type("server", "192.0.2.4:3390");
check("3390 typed as the server: a WebSocket gateway, which goes in Advanced", /WebSocket gateway/.test(await hint("serverHint")) && /Advanced/.test(await hint("serverHint")), await hint("serverHint"));
await type("server", "192.0.2.4:3388");
check("the server on 3388 without hashes: the hint says the ready link fills them", /rdp-kit-server link/.test(await hint("serverHint"))
  && await hint("portHint") === "" && await ev("document.getElementById('hopEnd').textContent") === "192.0.2.4:3388");
await type("server", "");
check("back to empty: no hint", await hint("serverHint") === "" && await hint("portHint") === "");
// from here on this host is an xrdp host (the checks below export, import and link it by its gateway)
await type("gateway", "127.0.0.1:3390");
check("another host's choice is its own: this one starts with FreeRDP's server", await isBox("ours", 3390), JSON.stringify(await box()));
await behind("behindXrdp");
check("an xrdp host: the route shows its gateway, SSH and xrdp's 3389, with the SSH line", /127\.0\.0\.1:3390[\s\S]*SSH[\s\S]*127\.0\.0\.1:3389/.test(await routeText())
  && !await ev("document.getElementById('routeSsh').hidden") && /via the WebSocket gateway|goes through the WebSocket gateway 127\.0\.0\.1:3390/.test(await hint("serverHint")));

// the passkey vault is a per-host choice, off by default
const vaultShown = () => ev("!document.getElementById('vaultPanel').hidden");
check("the vault is off by default", !await vaultShown());
await ev("document.getElementById('vaultKeep').click(), true"); await sleep(200);
check("keeping this host's password in the vault shows the vault", await vaultShown());
await ev("document.getElementById('vaultKeep').click(), true"); await sleep(200);
check("turning it off hides it and keeps the user", !await vaultShown() && await ev("document.getElementById('user').value") === "synthetic-user");

// export, encrypted with a passphrase, then import the file
await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: out });
const exported = join(out, "freerdp-web-hosts.encrypted.json");
rmSync(exported, { force: true });
await ev(`(() => { document.getElementById('hostExport').click(); document.getElementById('exportEncrypt').click();
  document.getElementById('exportPassphrase').value = 'synthetic passphrase';
  document.querySelector('#exportDialog button[value=ok]').click(); return true; })()`);
for (let i = 0; i < 40 && !existsSync(exported); i++) await sleep(250);
const file = existsSync(exported) ? readFileSync(exported, "utf8") : "";
check("export, encrypted: a file without readable hosts", file.includes('"encrypted"') && !file.includes("127.0.0.1") && !file.includes("lab-user"));
const doc = await send("DOM.getDocument", {});
const input = await send("DOM.querySelector", { nodeId: doc.root.nodeId, selector: "#hostImportFile" });
await send("DOM.setFileInputFiles", { nodeId: input.nodeId, files: [exported] });
for (let i = 0; i < 40 && !await ev("document.getElementById('importDialog').open"); i++) await sleep(100);
await ev(`(() => { document.getElementById('importPassphrase').value = 'synthetic passphrase';
  document.querySelector('#importDialog button[value=ok]').click(); return true; })()`);
for (let i = 0; i < 80 && (await hosts()).length < 4; i++) await sleep(250);   // PBKDF2 takes a moment
check("import with the passphrase adds the hosts, renamed", JSON.stringify((await hosts()).map((h) => h.replace("*", "")))
  === JSON.stringify(["My server", "Lab", "My server 2", "Lab 2"]));
await screenshot("page-hosts.png");
await ev("document.querySelector('#hostList .host').click(), true");

// the passkey vault, with a virtual passkey (PRF): a host's password saved encrypted, the
// IndexedDB record without it, and after a reload Connect unlocks the vault and gives the
// client exactly that password (read from the client's argv by this test, synthetic)
await send("WebAuthn.enable", { enableUI: false });
const PASSKEY = { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal",
  hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true };
let { authenticatorId } = await send("WebAuthn.addVirtualAuthenticator", { options: PASSKEY });
const vaultText = () => ev("document.getElementById('vaultStatus').textContent");
const waitFor = async (expr, ms = 15000) => { for (let t = 0; t < ms && !await ev(expr); t += 200) await sleep(200); return ev(expr); };
await ev("document.querySelectorAll('#hostList .host')[1].click(), true");   // "Lab"
await ev("document.getElementById('vaultKeep').click(), true");
await waitFor("!document.getElementById('vaultCreate').hidden");
await ev("document.getElementById('vaultCreate').click(), true");
await waitFor("!document.getElementById('vaultSave').hidden && !document.getElementById('vaultSave').disabled");
await ev("document.getElementById('pass').value = 'vault-synthetic-pw', true");
await ev("document.getElementById('vaultSave').click(), true");
check("vault: a host's password saved with a passkey", await waitFor("document.getElementById('vaultStatus').textContent.startsWith('Saved in the vault')"), await vaultText());
const record = await ev(`new Promise((done) => { const r = indexedDB.open('freerdp-credential-vault', 1);
  r.onsuccess = () => { const g = r.result.transaction('vault').objectStore('vault').get('default'); g.onsuccess = () => done(JSON.stringify(g.result)); }; })`);
check("vault: IndexedDB holds no password, user or address", !/vault-synthetic-pw|lab-user|13390/.test(record) && record.includes("ciphertext"));
await send("Page.reload");
for (let i = 0; i < 120 && !await ev("document.getElementById('status')?.textContent === 'ready'"); i++) await sleep(500);
await ev("document.querySelectorAll('#hostList .host')[1].click(), true");
check("vault: after a reload the host says its password is saved", (await vaultText()).startsWith("Saved. Connect asks"));
await ev("window.__argv = null; window.__callMain = Module.callMain; Module.callMain = (a) => { window.__argv = a.slice(); return window.__callMain(a); }; true");
await ev("document.getElementById('go').click(), true");
// a person moves the mouse: with the virtual passkey, the headless page's tasks wait for input
await sleep(1000);
await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 20, y: 20 });
await waitFor("window.__argv !== null");
check("vault: Connect unlocks it and the client gets the saved password",
  await ev("window.__argv?.includes('/p:vault-synthetic-pw') && window.__argv.includes('/u:lab-user')"),
  await ev("window.__argv ? '' : 'status: ' + document.getElementById('status').textContent"));
await ev("window.__argv = null; true");
await send("Page.reload");   // callMain runs once per page: a fresh page for the checks below
for (let i = 0; i < 120 && !await ev("document.getElementById('status')?.textContent === 'ready'"); i++) await sleep(500);
// several keys for one vault: a second passkey on another authenticator (a security key, here
// a virtual USB one) and a recovery code; then each opens the vault on its own
const keyList = () => ev("[...document.querySelectorAll('#vaultKeyList li')].map((li) => li.firstChild.textContent).join(' | ')");
await ev("document.querySelectorAll('#hostList .host')[1].click(), true");
await ev("document.getElementById('vaultUnlock').click(), true");
await waitFor("!document.getElementById('vaultKeys').hidden");
const second = (await send("WebAuthn.addVirtualAuthenticator", { options: { ...PASSKEY, transport: "usb" } })).authenticatorId;
await ev("document.getElementById('vaultKeyName').value = 'Security key', document.getElementById('vaultAddKey').click(), true");
await waitFor("document.querySelectorAll('#vaultKeyList li').length === 2");
check("vault: a second passkey, from another authenticator, is added", (await keyList()).includes("Passkey: Security key"),
  (await keyList()) + " / " + await ev("document.getElementById('hostStatus').textContent"));
await ev("document.getElementById('vaultNewCode').click(), true");
await waitFor("!document.getElementById('vaultCodeBox').hidden");
const code = await ev("document.getElementById('vaultCodeText').textContent");
check("vault: a recovery code is shown once", /^([A-Z2-9]{4}-){6}[A-Z2-9]{4}$/.test(code) && (await keyList()).includes("Recovery code"), await keyList());
await ev("document.getElementById('advancedPanel').open = true, true"); await screenshot("page-vault-keys.png");
const stored = await ev(`new Promise((done) => { const r = indexedDB.open('freerdp-credential-vault', 1);
  r.onsuccess = () => { const g = r.result.transaction('vault').objectStore('vault').get('default'); g.onsuccess = () => done(JSON.stringify(g.result)); }; })`);
check("vault: the record keeps 3 keys and no names", JSON.parse(stored).keys.length === 3 && !/Security key|Recovery code/.test(stored));
await ev("document.getElementById('vaultLock').click(), true");
await send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });   // the first passkey is gone
await ev("document.getElementById('vaultUnlock').click(), true");
check("vault: the second passkey opens it without the first", await waitFor("!document.getElementById('vaultKeys').hidden"),
  await ev("document.getElementById('hostStatus').textContent"));
check("vault: the key list says which key opened it", (await keyList()).includes("Security key, added") && (await keyList()).match(/Security key[^|]*opened it now/), await keyList());
await ev("document.getElementById('vaultLock').click(), true");
await send("WebAuthn.removeVirtualAuthenticator", { authenticatorId: second });   // no passkey at all
check("vault: locked, it offers the recovery code", await waitFor("!document.getElementById('vaultRecover').hidden"));
await ev(`document.getElementById('vaultCodeInput').value = ${JSON.stringify(code.toLowerCase())}, document.getElementById('vaultCodeUnlock').click(), true`);
check("vault: the recovery code opens it without any passkey", await waitFor("!document.getElementById('vaultKeys').hidden"),
  await ev("document.getElementById('hostStatus').textContent"));
await ev("document.getElementById('vaultLock').click(), true");
({ authenticatorId } = await send("WebAuthn.addVirtualAuthenticator", { options: PASSKEY }));   // a new device, for the checks below

// the vault's passkey is gone (removed from the system, or kept on another device): Delete the
// vault, clicked twice, starts over without it; the host stays, its saved password goes
await send("WebAuthn.clearCredentials", { authenticatorId });
await ev("document.querySelectorAll('#hostList .host')[1].click(), true");
await ev("document.getElementById('vaultDelete').click(), true"); await sleep(300);
const armed = await ev("document.getElementById('vaultDelete').textContent + ' | ' + document.getElementById('hostStatus').textContent");
await ev("document.getElementById('vaultDelete').click(), true");
await waitFor("!document.getElementById('vaultCreate').hidden");
const gone = await ev(`new Promise((done) => { const r = indexedDB.open('freerdp-credential-vault', 1);
  r.onsuccess = () => { const g = r.result.transaction('vault').objectStore('vault').get('default'); g.onsuccess = () => done(g.result === undefined); }; })`);
check("vault: Delete the vault asks twice, then deletes it without its passkey", /click again/.test(armed) && /1 saved password/.test(armed)
  && gone && !await ev("FreeRDPHostsUI.current().vaultSaved"), armed);
await ev("document.getElementById('vaultCreate').click(), true");
check("vault: a new passkey creates a new vault after that", await waitFor("!document.getElementById('vaultSave').hidden && !document.getElementById('vaultSave').disabled"),
  await vaultText());
await ev("document.getElementById('vaultLock').click(), document.querySelector('#hostList .host').click(), true");
logs.length = 0;

// full screen, the page's own way in and out (toggleFullscreen, as the toolbar and the hotkey do):
// it binds the browser's exitFullscreen when it may be missing (iPhone, #368), so it must still work here.
// Called from a real click (Input.dispatchMouseEvent) on a button put over the page for it, as the
// toolbar's button calls it: on Chrome 157 a click made by Runtime.evaluate no longer lets a page go
// full screen (#371, the release kit's site run 43557603052: "in false").
async function realClick(code) {
  const at = await ev(`(() => { const b = document.createElement("button"); b.id = "testRealClick"; b.textContent = "test";
    b.style.cssText = "position:fixed;left:0;top:0;width:48px;height:48px;z-index:2147483647";
    b.onclick = () => { b.remove(); window.__realClicked = true; ${code}; }; window.__realClicked = false; document.body.append(b);
    return document.elementFromPoint(24, 24) === b; })()`);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"])
    await send("Input.dispatchMouseEvent", { type, x: 24, y: 24, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
  const clicked = await ev("window.__realClicked"); await ev("document.getElementById('testRealClick')?.remove(), true");
  return at && clicked;
}
const clickIn = await realClick("toggleFullscreen()"); await sleep(1000);
const fsIn = await ev("!!document.fullscreenElement");
const clickOut = await realClick("toggleFullscreen()"); await sleep(1000);
const fsOut = await ev("!document.fullscreenElement");
check("full screen: the page enters it and leaves it", clickIn && clickOut && fsIn && fsOut, `in ${fsIn}, out ${fsOut}, clicked for real ${clickIn}, ${clickOut}`);

// session settings as a user clicks them; the mstsc shortcuts; a gateway port with no server
await ev(`(() => { for (const s of ['input[name=codec][value="bandwidth"]', 'input[name=strategy][value="bandwidth"]',
  '#optClipboard', 'input[name=keys][value="mstsc"]', '#sessionPanel > summary']) document.querySelector(s).click();
  document.getElementById('gateway').value = '127.0.0.1:1'; document.getElementById('user').value = 'synthetic-user';
  document.getElementById('pass').value = 'synthetic-password';
  return true; })()`);
// Video: Least data, every codec in the server's own order (Least CPU depends on the browser's hardware);
// HEVC only where this browser decodes it, 4:4:4 where it can (the client's own codec strings)
const hevc = await ev(`(async () => { const ok = async (codec) => typeof VideoDecoder === "function" && (await VideoDecoder.isConfigSupported({ codec })).supported;
  return await ok("hvc1.4.10.L120.9E.08") ? "HEVC:i444," : await ok("hvc1.1.6.L93.B0") ? "HEVC:i420," : ""; })()`);
const expected = `/gfx:AV2:i444,AV1:i444,${hevc}AVC444,AVC420,progressive,RFX /sound -clipboard /network:broadband-low +compression /compression-level:2`;
// the page asks the browser too, and redraws when the answers are in
for (let i = 0; i < 30 && await ev("document.getElementById('preview').textContent") !== expected; i++) await sleep(100);
check("the settings preview", await ev("document.getElementById('preview').textContent") === expected, `HEVC in this browser: ${hevc || "none"}`);
// the HEVC row: Colour and Bit depth (Automatic, 10-bit, 8-bit); AV1 and AV2 show 8-bit, greyed: 10-bit comes later
const rowsBits = await ev(`[...document.querySelectorAll("#codecList li[data-id]")].map((li) => {
  const b = li.querySelector("select.bits");
  return [li.dataset.id, b ? [...b.options].map((o) => o.value).join("/") + (b.disabled ? " greyed" : "") : ""]; })`);
check("the bit depth: HEVC chooses it, AV1 and AV2 show 8-bit greyed, the others have none",
  JSON.stringify((rowsBits ?? []).sort()) === JSON.stringify(Object.entries({ av1: "8 greyed", av2: "8 greyed", h264: "", hevc: hevc ? "auto/10/8" : "auto/10/8 greyed", progressive: "", rfx: "" })),
  JSON.stringify(rowsBits));
await screenshot("page-settings.png");
// the transport mode (Automatic here) goes last, after +auto-reconnect, to a client that knows FreeRDP's /transport
// (its SOCKFS hook says so: Module.freerdpTransports.mode); an older client gets nothing for Automatic. Asked before
// Connect: nothing listens on the port, so on a fast machine the first try has ended 4 s later, and Module is then the
// next client, not loaded yet: it knew nothing, and the check failed on a right command line (2026-12-22)
const knowsTransport = await ev("globalThis.Module?.freerdpTransports?.mode === true");
await ev("document.getElementById('go').click(), true");
await sleep(4000);
const cmd = logs.find((l) => l.startsWith("[page] sdl-freerdp ")) || "";
check("the client gets the settings", cmd.endsWith(expected + " +auto-reconnect" + (knowsTransport ? " /transport:auto" : "")),
  `${knowsTransport ? "client takes /transport" : "client without /transport"}: ${cmd.slice(19)}`);
check("the password is masked in the log", cmd.includes("/p:***") && !logs.some((l) => l.includes("synthetic-password")));
check("the user is masked in the log", cmd.includes("/u:***") && !logs.some((l) => l.includes("synthetic-user")));
check("the password field is cleared", await ev("document.getElementById('pass').value") === "");
check("the client tried to connect", logs.some((l) => /ERRCONNECT_|tcp-shim|WebSocket/.test(l)));
// FreeRDP's own counters (client-stats.js): the names a client has, read in the browser from the
// real client. No session here, so every value is 0; a client without the list skips this
const stats = await ev(`(() => { const names = window.freerdpClientStats.index(Module); if (!names) return null;
  const now = window.freerdpClientStats.read(Module, names);
  // AV1's decoder by either name set: RDPGFX_CODECID_AV1_* (FreeRDP from 20261113) or RDPGFX_DECODER_AV1_*
  const av1 = ["RDPGFX_CODECID_AV1_", "RDPGFX_DECODER_AV1_"].some((p) => names.has(p + "PICTURES") && names.has(p + "FAILED"));
  return { names: names.size, need: av1 && ["NETWORK_RTT_AVERAGE_MS", "NETWORK_BANDWIDTH_KBPS", "AUDIO_WAVES", "AUDIO_DELAY_MS"].every((n) => names.has(n)),
    decoders: window.freerdpClientStats.hasDecoders(now), numbers: Object.values(now).every((v) => typeof v === "number"),
    unused: names.has("FREERDP_CLIENT_STATS_UNUSED") || [...names.keys()].some((n) => n.startsWith("RDPGFX_CODECID_UNKNOWN")) }; })()`);
if (stats) check("FreeRDP's counters are read by name in the browser", stats.names > 50 && stats.need && stats.decoders && stats.numbers && !stats.unused, JSON.stringify(stats));
else console.log("SKIP  this client has no counters list");
// Info with those counters, or without (a client that has none): it draws, and hides what it lacks
const infoText = await ev(`(() => { const i = document.getElementById('info'), was = i.hidden; i.hidden = false; updateInfo(); const s = document.getElementById('infoTable').innerText; i.hidden = was; return s; })()`);
check("Info draws with this client", /Network in/.test(infoText || "") && (stats ? /Round trip \(measured by the server\)\s+not measured/.test(infoText) && !/AV1 frames|AV1 decode\b/.test(infoText) &&
  /Network in \(RDP\)/.test(infoText) && /Network out \(RDP\)/.test(infoText) : !/Round trip/.test(infoText) && /AV1 frames/.test(infoText)), stats ? "with counters" : "without counters");
await ev("document.getElementById('canvas').focus(), true");
await key("rawKeyDown", "Control", "ControlLeft", 17, 2); await key("rawKeyDown", "Alt", "AltLeft", 18, 3);
await key("rawKeyDown", "End", "End", 35, 3); await key("keyUp", "End", "End", 35, 3);
await key("keyUp", "Alt", "AltLeft", 18, 2); await key("keyUp", "Control", "ControlLeft", 17, 0);
await sleep(300);
check("mstsc: Ctrl + Alt + End sends Ctrl + Alt + Delete", logs.includes("[page] Ctrl + Alt + End: sent Ctrl + Alt + Delete"));
// a host's link: ?v=<address> selects the saved host with it, or adds one; Copy link gives it
// a host not selected now, with an address no other host has (the checks above changed some)
const pick = await ev(`(() => {
  const all = [...document.querySelectorAll('#hostList .host')].map((b, i) => ({ i, on: b.getAttribute('aria-checked') === 'true',
    where: b.querySelector('span').textContent }));
  return all.find((h) => !h.on && /:[0-9]+$/.test(h.where) && all.filter((o) => o.where === h.where).length === 1);   // a host with an address
})()`);
if (!pick) console.log("hosts at the link check: " + await ev("JSON.stringify([...document.querySelectorAll('#hostList .host')].map((b) => b.textContent))"));
// the page behind a link, once it is the new one and shows its hosts, for up to 15 s: after a fixed 1.5 s a machine short
// of memory had not drawn them yet, and the test ended with an error on a right page (2026-12-23)
const follow = async (link) => {
  await ev("window.beforeTheLink = true");
  await send("Page.navigate", { url: `${ORIGIN}/index.html${link}` });
  for (let i = 0; i < 150 && !await ev("!window.beforeTheLink && document.readyState === 'complete' && !!document.querySelector('#hostList .host')"); i++) await sleep(100);
};
await follow(`?v=${pick.where}`);
check(`a link with a saved host's address selects that host (${pick.where})`,
  !!(await hosts())?.[pick.i]?.endsWith("*") && await ev("location.search") === "", `${JSON.stringify(await hosts())}, ${await ev("location.search")}`);
// a saved host after a load: the choice starts with FreeRDP's server again, on that host's own gateway port
check("a saved host with a gateway, after a load: FreeRDP's server first, its lines on the host's port",
  /^127\.0\.0\.1:\d+$/.test(pick.where) && await isBox("ours", pick.where.split(":")[1]), `${pick.where} ${JSON.stringify(await box())}`);
await follow("?v=192.0.2.7:3390");
const linked = await hosts();
check("a link with a new address adds a host for it", linked.length === 5 && linked[4] === "192.0.2.7:3390*"
  && await ev("document.getElementById('gateway').value") === "192.0.2.7:3390", JSON.stringify(linked));
await ev("document.getElementById('hostLink').click(), true"); await sleep(300);
check("Copy link gives the host's link", (await ev("document.getElementById('hostStatus').textContent")).includes("/index.html?v=192.0.2.7:3390"),
  await ev("document.getElementById('hostStatus').textContent"));

// the PO's must (b), 20261212: the server's ready link fills the Server field (its 3388 address), no gateway
const H1 = "3f".repeat(32), PIN = "07".repeat(32);
await follow(`?ready=1#wt=192.0.2.8:3388&hashes=${H1}&pin=${PIN}&user=link-user`);
check("the ready link: a new host whose Server is the link's 3388 address, no gateway, WebTransport on the route",
  await ev("document.getElementById('server').value") === "192.0.2.8:3388" && await ev("document.getElementById('gateway').value") === ""
  && await ev("document.getElementById('hopEnd').textContent") === "192.0.2.8:3388" && !/3389|3390/.test(await routeText())
  && (await hosts()).at(-1) === "192.0.2.8:3388*", `${JSON.stringify(await hosts())} ${await routeText()}`);
await ev("document.getElementById('hostLink').click(), true"); await sleep(300);
check("Copy link of that host is a ready link again (address, hashes, pin; never the user)",
  (await ev("document.getElementById('hostStatus').textContent")).includes(`#wt=192.0.2.8:3388&hashes=${H1}&pin=${PIN}`)
  && !(await ev("document.getElementById('hostStatus').textContent")).includes("link-user"), await ev("document.getElementById('hostStatus').textContent"));

// his fault 2 (20261212): no codec ticked is never sent; the list says so in red and offers Default order; Connect refuses
await ev(`(() => { document.querySelector('input[name=codec][value="custom"]').click();
  // each click redraws the list: the next ticked box is looked up again
  for (let c, n = 0; (c = document.querySelector('#codecList input[data-act=on]:checked')) && n < 10; n++) c.click(); return true; })()`); await sleep(200);
const none = await ev("document.querySelector('#codecList li.none')?.textContent ?? ''");
check("no codec ticked: the list says so, with Default order", /^No codec is ticked: tick at least one, or choose Default order\./.test(none) && /Default order$/.test(none), none);
check("no codec ticked: the preview sends no /gfx at all, and no ':off'", !/gfx|:off/.test(await ev("document.getElementById('preview').textContent")),
  await ev("document.getElementById('preview').textContent"));
await ev("document.getElementById('pass').value = 'x', document.getElementById('go').click(), true"); await sleep(500);
check("no codec ticked: Connect refuses with the same words", /^No codec is ticked/.test(await ev("document.getElementById('status').textContent")),
  await ev("document.getElementById('status').textContent"));
await ev("document.querySelector('#codecList [data-act=default]').click(), true"); await sleep(200);
check("Default order: Video back to Automatic, a bare /gfx", await ev("document.querySelector('input[name=codec]:checked').value") === "auto"
  && /^\/gfx /.test(await ev("document.getElementById('preview').textContent")));
check("no page errors", !logs.some((l) => l.startsWith("EXCEPTION")), logs.filter((l) => l.startsWith("EXCEPTION")).join("; "));

writeFileSync(join(out, "page.log"), logs.join("\n") + "\n");
ws.close(); chrome.kill();
console.log(`${fails ? "FAILED" : "PASSED"}: screenshots and log in ${out}`);
process.exit(fails ? 1 : 0);
