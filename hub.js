// The page as one of a session hub's devices (freerdp-session-hub).
//
// page ==WebTransport==> hub <==its line== helper -> desktop server
//
// The link of `invite web` (#hub=<address>&hash=<its certificate>,<the next>&code=…, never sent to a server) lets this
// browser join once. It makes a key of its own then. In a WebTransport session the first stream carries a TLS 1.3
// of ours (hub-seal.js, the hub's own hub_seal.c) in which page and hub show their keys, and in it the hub's words:
// join, list, hello, connect. Every further stream is a pipe to the computer's helper, with a TLS 1.3 from here to
// there: the hub passes on what it can't read. FreeRDP sees a WebSocket, as with wt-shim.js.
(function (root) {
  "use strict";
  const KEY = "freerdp-web-hub", LINK = "freerdp-web-hub-link", WAIT_MS = 10000;
  const SESSION = 0, ASK = 1, WORDS = 2;   // page_seal_new's kinds
  const say = (text) => { console.log("[hub] " + text); if (typeof log === "function") log("[hub] " + text); };
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { return null; } };
  const save = (hub) => localStorage.setItem(KEY, JSON.stringify(hub));
  const t = (key, text, vars) => root.FreeRDPi18n?.t(key, fill(text, vars), vars) ?? fill(text, vars);
  const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (all, k) => vars?.[k] ?? all);
  // what the page says when something is not as it must be: English here, the others in i18n.js
  const WHY = {
    changed: ["hub.changed", "{name} has another key than the one you confirmed. Nothing was sent."],
    wrongHub: ["hub.wrongHub", "This is not the hub that made the link. Nothing was sent."],
    used: ["hub.used", "This link was already used. Make a new one at the hub."],
    old: ["hub.old", "This link is too old. Make a new one at the hub."],
    unknown: ["hub.unknown", "The hub doesn't know this link. Make a new one at the hub."],
    removed: ["hub.removed", "This browser was removed from the hub."],
    noAnswer: ["hub.noAnswer", "The hub doesn't answer. It may be off, your network may block UDP, or it is not the hub you joined. The desktop app on Linux and Mac can also use TCP."],
    noWebTransport: ["hub.noWebTransport", "This browser can't use the hub: it has no WebTransport."],
    off: ["hub.off", "{name} is off."],
    refused: ["hub.refused", "The hub couldn't let this browser in. The hub's own messages say why."],
  };
  // what may stand in the hub's list, as in hub_register.c: its words end up in addresses and in the page's memory
  const ID = /^[1-9]\d{8}$/, NAME = /^(?=.{1,32}$)(?![-.])(?=.*[A-Za-z])[\w.-]+$/;
  class HubError extends Error { constructor(why, vars) { super(fill(WHY[why][1], vars)); this.why = why; this.vars = vars; } }
  const words = (e) => (e.why ? t(...WHY[e.why], e.vars) : e.message);
  const numbers = { openMs: 0, openBytes: 0, sealMs: 0, sealBytes: 0 };   // the second seal's own work

  // ---- the seal (WebAssembly)
  let seals = null;
  const module = () => seals ??= new Promise((yes, no) => {
    const s = document.createElement("script");
    s.src = "hub-seal.js"; s.onload = () => createHubSeal().then(yes, no); s.onerror = () => no(new Error("hub-seal.js did not load"));
    document.head.append(s);
  });
  class Seal {
    constructor(M, kind, want) {
      this.M = M; this.size = 0; this.at = 0;
      const p = M._malloc(80); M.stringToUTF8(want || "", p, 80);
      this.s = M._page_seal_new(kind, p); M._free(p);
      if (!this.s) throw new Error("no seal");
    }
    _in(bytes) {
      if (bytes.length > this.size) { this.M._free(this.at); this.size = 2 * bytes.length; this.at = this.M._malloc(this.size); }
      this.M.HEAPU8.set(bytes, this.at);
      return this.at;
    }
    take(which) {
      const n = this.M._page_seal_len(this.s, which);
      if (!n) return null;
      const from = this.M._page_seal_data(this.s, which), out = this.M.HEAPU8.slice(from, from + n);
      this.M._page_seal_took(this.s, which);
      return out;
    }
    read(bytes) { const t = performance.now(), rc = this.M._page_seal_read(this.s, this._in(bytes), bytes.length); numbers.openMs += performance.now() - t; numbers.openBytes += bytes.length; return rc; }
    write(bytes) { const t = performance.now(), rc = this.M._page_seal_write(this.s, this._in(bytes), bytes.length); numbers.sealMs += performance.now() - t; numbers.sealBytes += bytes.length; return rc; }
    get open() { return !!this.M._page_seal_open(this.s); }
    get key() { return this.M.UTF8ToString(this.M._page_seal_key(this.s)); }
    free() { if (this.s) { this.M._page_seal_free(this.s); this.M._free(this.at); this.s = 0; } }
  }

  // ---- one stream with a seal around it
  class Sealed {
    static async open(wt, M, kind, want) {
      const c = new Sealed(), stream = await wt.createBidirectionalStream();
      c.seal = new Seal(M, kind, want);
      c.reader = stream.readable.getReader(); c.writer = stream.writable.getWriter();
      c.writer.closed.catch(() => {});
      c._send();
      while (!c.seal.open) if (!(await c._more())) {
        const why = c.seal.s && M._page_seal_refused(c.seal.s) ? (kind === WORDS ? "wrongHub" : "changed") : "";
        c.free(); throw why ? new HubError(why, { name: "" }) : new Error(kind === WORDS ? "the hub ended the line" : "the computer ended the connection");
      }
      return c;
    }
    _send() { const out = this.seal.take(0); if (out) this.writer.write(out).catch(() => { this.over = true; }); }
    // reads once; false: nothing more comes
    async _more() {
      const { value, done } = await this.reader.read().catch(() => ({ done: true }));
      if (done || !this.seal.s) { this.over = true; return false; }
      const rc = this.seal.read(value);
      this._send();
      if (rc) { this.over = true; this.broken = rc < 0; }
      return rc === 0;
    }
    async read() {   // the next plain bytes, or null
      for (;;) {
        const plain = this.seal.s ? this.seal.take(1) : null;
        if (plain) return plain;
        if (this.over || !(await this._more()) && !this.seal.s) return null;
      }
    }
    write(bytes) { if (this.over || this.seal.write(bytes)) return false; this._send(); return true; }
    free() { this.over = true; this.reader.cancel().catch(() => {}); this.seal.free(); }
  }

  // ---- a line to the hub
  const files = (M, hub) => { M.FS.writeFile("/line.key", hub.key); M.FS.writeFile("/line.crt", hub.crt); };
  class Line {
    static async open(hub) {
      if (!root.WebTransport) throw new HubError("noWebTransport");
      const M = await module(), l = new Line();
      files(M, hub); l.M = M; l.rest = "";
      const pinned = hub.hashes.map((h) => ({ algorithm: "sha-256", value: Uint8Array.from(h.match(/../g), (b) => parseInt(b, 16)) }));
      l.wt = new WebTransport(`https://${hub.address}/rdp`, { serverCertificateHashes: pinned });
      l.wt.closed.catch(() => {});
      let timer;
      try {
        await Promise.race([(async () => { await l.wt.ready.catch(() => { throw new HubError("noAnswer"); }); l.words = await Sealed.open(l.wt, M, WORDS, hub.fingerprint); })(),
          new Promise((_, no) => { timer = setTimeout(() => no(new HubError("noAnswer")), WAIT_MS); })]);
      } catch (e) { l.close(); throw e; } finally { clearTimeout(timer); }
      return l;
    }
    say(word) { this.words.write(new TextEncoder().encode(word + "\n")); }
    async hear() {   // one line, or null
      for (;;) {
        const at = this.rest.indexOf("\n");
        if (at >= 0) { const line = this.rest.slice(0, at); this.rest = this.rest.slice(at + 1); return line; }
        const more = await this.words.read();
        if (!more) return null;
        this.rest += new TextDecoder().decode(more);
      }
    }
    pipe(kind, want) { return Sealed.open(this.wt, this.M, kind, want); }
    close() { this.words?.free(); try { this.wt.close(); } catch (e) { /* never opened */ } }
  }

  // ---- what a person does
  const JOIN = { 1: "unknown", 2: "used", 3: "old", 4: "unknown" };   // hub_register.h's hubJoin
  // off the hub's list: its key is worth nothing any more, here neither
  const forget = () => localStorage.removeItem(KEY);
  const removed = () => { forget(); return new HubError("removed"); };
  function parse(link) {
    const q = new URLSearchParams(link.replace(/^#/, "")), code = q.get("code") || "", hashes = (q.get("hash") || "").split(","), address = q.get("hub") || "";
    if (!/^[0-9a-f]{96}$/.test(code) || !hashes.every((h) => /^[0-9a-f]{64}$/.test(h)) || !/^(\[[0-9a-fA-F:.]+\]|[^\s:/[\]]+):\d{1,5}$/.test(address)) throw new Error("this is no hub's link");
    return { address, hashes, secret: code.slice(0, 32), fingerprint: code.slice(32) };
  }
  async function join(link) {
    const { secret, ...hub } = parse(link), M = await module(), before = load();
    if (M._page_key_make()) throw new Error("no key could be made");
    hub.key = M.FS.readFile("/line.key", { encoding: "utf8" }); hub.crt = M.FS.readFile("/line.crt", { encoding: "utf8" }); hub.known = {};
    const l = await Line.open(hub);
    try {
      l.say(`join 1 app - typed ${secret}`);
      const [word, rc, id] = (await l.hear() || "").split(" ");
      if (word !== "join" || !["0", "8"].includes(rc)) throw new HubError(JOIN[rc] || "refused");
      if (before) await leave().catch(() => {});   // one hub at a time: the one before forgets this browser
      hub.id = id; save(hub);
      say(`joined the hub at ${hub.address}`);
      return id;
    } finally { l.close(); }
  }
  async function leave() {
    const l = await Line.open(load());
    try { l.say("leave"); const answer = await l.hear(); if (answer !== "left" && answer !== "removed") throw new HubError("refused"); forget(); } finally { l.close(); }
  }
  async function list() {
    const l = await Line.open(load()), out = [], hashes = [];
    try {
      l.say("list");
      for (let line; (line = await l.hear()) && line !== "end";) {
        if (line === "removed") throw removed();
        const [word, id, name, state] = line.split(" ");
        if (word === "cert" && /^[0-9a-f]{64}$/.test(id)) hashes.push(id);
        if (word === "computer" && ID.test(id) && (name === "-" || NAME.test(name))) out.push({ id, name: name === "-" ? "" : name, state });
      }
      // the hub's certificates for the year from today: a browser that comes back within it needs no new link
      const hub = load();
      if (hashes.length && hub) save({ ...hub, hashes });
      return out;
    } finally { l.close(); }
  }
  // a line on which this computer can be reached
  async function reach(id) {
    const l = await Line.open(load());
    try {
      l.say("hello 1 app");
      const hello = await l.hear();
      if (hello === "removed") throw removed();
      if (hello !== "welcome") throw new HubError("refused");
      l.say("connect " + id);
      for (let line; (line = await l.hear());) {
        if (line === "ready") return l;
        if (line === "removed") throw removed();
        if (line === "off" || line === "unknown") throw new HubError("off", { name: nameOf(id) });
      }
      throw new Error("the hub ended the line");
    } catch (e) { l.close(); throw e; }
  }
  // the first time: which key does it show? Nothing else is sent. The helper ends that pipe itself.
  async function ask(id) {
    const l = await reach(id);
    try { const p = await l.pipe(ASK, ""), key = p.seal.key; p.free(); return key; } finally { l.close(); }
  }
  const own = (o, id) => (o && Object.hasOwn(o, id) ? o[id] : "");
  const nameOf = (id) => own(load()?.names, id) || id, keyOf = (id) => own(load()?.known, id);
  const trust = (id, key) => { const hub = load(); hub.known[id] = key; save(hub); };
  // which computer a name led to the last time: pairs, for a name may be any word of JavaScript's too
  const wentTo = (name) => new Map(load()?.went).get(name);
  const went = (c) => { const hub = load(); hub.went = [...new Map(hub.went).set(c.name, c.id)]; save(hub); };

  // ---- FreeRDP's socket (the surface SOCKFS uses, as in wt-shim.js)
  const idOf = (host) => /^([1-9]\d{8})\.hub(:\d+)?$/.exec(String(host || "").trim())?.[1] ?? "";
  // an address of a hub that leads to no computer of one: it must not go to a gateway or a server, with the
  // password behind it. @return that address, or ""
  const astray = (h) => (h.direct ? [h.directHost, h.wtAddress] : [idOf(h.host) ? "" : h.host, h.wtAddress])
    .find((a) => /\.hub\.?(:\d*)?\/*$/i.test(String(a || "").trim())) ?? "";
  function socketClass(id, hooks) {
    return class HubSocket extends EventTarget {
      static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
      constructor(url) {
        super();
        Object.assign(this, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3, url: String(url), readyState: 0, binaryType: "arraybuffer",
          protocol: "binary", extensions: "", bufferedAmount: 0, freerdpTransport: "TCP", _on: {} });
        for (const type of ["open", "message", "error", "close"]) this.addEventListener(type, (e) => { this._on[type]?.call(this, e); });
        this._run();
      }
      get onopen() { return this._on.open ?? null; } set onopen(f) { this._on.open = f; }
      get onmessage() { return this._on.message ?? null; } set onmessage(f) { this._on.message = f; }
      get onerror() { return this._on.error ?? null; } set onerror(f) { this._on.error = f; }
      get onclose() { return this._on.close ?? null; } set onclose(f) { this._on.close = f; }
      async _run() {
        const known = keyOf(id);
        try {
          if (!known) throw new Error("this computer's key is not known yet");   // never without one
          this._line = await reach(id);
          this._pipe = await this._line.pipe(SESSION, known);
        } catch (e) { if (e.why === "changed") e = new HubError("changed", { name: nameOf(id) }); say(e.message); told(e); hooks?.failed?.(words(e)); this.dispatchEvent(new Event("error")); this._end(4001, e.message); return; }
        if (this.readyState !== this.CONNECTING) { this._line.close(); return; }
        say(`through the hub ${load().address}: WebTransport, sealed to the computer`);
        hooks?.transport?.(t("hub.way", "Through your hub"));
        this.readyState = this.OPEN;
        told(null);
        this._listen();
        this.dispatchEvent(new Event("open"));
        for (let bytes; (bytes = await this._pipe.read());) this.dispatchEvent(new MessageEvent("message", { data: bytes.buffer }));
        if (this.readyState === this.CLOSED) return;
        this._end(this._pipe.broken ? 1006 : 1000, "the computer ended the connection");
        // why? A browser may lose the hub's last word when the line ends with it: asked again, it says it again
        if (load()) list().catch((e) => { if (e.why === "removed") told(e); });
      }
      // the hub's words while the session runs: only that this browser is out ends it
      async _listen() {
        for (let line; (line = await this._line.hear());) if (line === "removed") { const e = removed(); say(e.message); told(e); this._end(4002, e.message); return; }
      }
      _end(code, reason) {
        if (this.readyState === this.CLOSED) return;
        this.readyState = this.CLOSED;
        this._pipe?.free(); this._line?.close();
        this.dispatchEvent(new CloseEvent("close", { code, reason, wasClean: code === 1000 }));
      }
      send(data) {
        if (this.readyState !== this.OPEN) return;
        const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        if (!this._pipe.write(bytes)) this._end(1006, "the pipe is over");
      }
      close() { if (this.readyState < this.CLOSING) this._end(1000, "closed"); }
    };
  }

  // ---- the panel
  let told = () => {};   // a session's trouble, said in the panel
  function panel() {
    const make = (tag, text, id) => { const e = document.createElement(tag); if (text) e.textContent = text; if (id) e.id = id; return e; };
    const box = make("section", "", "hubPanel"), body = make("div");
    box.className = "hosts"; box.hidden = true; box.append(body);
    document.getElementById("hostList").closest("section").before(box);
    let view = null, trouble = null;
    const line = (text, id) => { const p = make("p", text, id); p.className = "hint"; return p; };
    const draw = () => { box.hidden = !view; if (!view) return; body.replaceChildren(...view());
      const p = line(trouble ? words(trouble) : "", "hubSays"); p.setAttribute("role", "status"); body.append(p); };
    const show = (v, e = null) => { view = v; trouble = e; draw(); };
    const failed = (e) => { if (!e) { trouble = null; draw(); return; } say(e.message); show(load() ? view === listing || !link() ? listing : view : link() ? asking : () => [], e); if (!load()) all = []; };
    const button = (text, id, fn) => { const b = make("button", text, id); b.type = "button"; b.className = "small";
      b.onclick = async () => { b.disabled = true; try { await fn(); } catch (e) { failed(e); } finally { b.disabled = false; } }; return b; };
    told = failed;

    const link = () => sessionStorage.getItem(LINK), drop = () => sessionStorage.removeItem(LINK);
    const asking = () => [make("h2", t("hub.join", "Join your hub at {hub}?", { hub: hubOf(link()) })), line(t("hub.joinWhat", "This browser will then see the computers of this hub.")),
      button(t("hub.joinYes", "Join"), "hubJoin", async () => { const l = link(); try { await join(l); } catch (e) { if (JOIN_OVER.includes(e.why)) { drop(); show(load() ? listing : () => [], e); return; } throw e; } drop(); await look(); }), " ",
      button(t("hub.joinNo", "Not now"), "hubNotNow", async () => { drop(); if (load()) await look(); else show(null); })];

    let all = [];
    const listing = () => {
      const rows = make("div", "", "hubList"); rows.className = "host-list";
      for (const c of all) {
        const b = button("", "hub-" + c.id, () => pick(c)); b.className = "host";
        b.append(make("b", c.name || c.id), make("span", `${spaced(c.id)} · ${c.state === "on" ? t("hub.on", "on") : t("hub.stateOff", "off")}`));
        rows.append(b);
      }
      return [make("h2", t("hub.list", "Your computers")), all.length ? rows : line(t("hub.empty", "No computer has joined this hub yet.")),
        button(t("hub.leave", "Leave this hub"), "hubLeave", async () => { await leave(); all = []; show(null); })];
    };
    const look = async () => { all = await list(); const hub = load(); hub.names = Object.fromEntries(all.map((c) => [c.id, c.name])); save(hub); show(listing); };

    const fillForm = (c) => {
      if (c.name) went(c);
      const address = c.id + ".hub:3388";
      FreeRDPHostsUI.openHub(address, c.name || c.id);
      show(listing); document.getElementById("user").focus();
    };
    const spaced = (id) => id.replace(/(...)(?=.)/g, "$1 ");
    const pick = async (c) => {
      const before = c.name && wentTo(c.name);
      if (!before || before === c.id) return confirm(c);
      show(() => [make("h2", t("hub.moved", "{name} is another computer than last time: {before} before, {now} now.", { name: c.name, before: spaced(before), now: spaced(c.id) })),
        line(t("hub.movedWhy", "If you didn't set it up again, ask whoever runs the hub.")),
        button(t("hub.movedYes", "Connect all the same"), "hubMovedYes", () => confirm(c)), " ", button(t("hub.no", "No"), "hubMovedNo", async () => show(listing))]);
      document.getElementById("hubMovedNo").focus();   // No is the default
    };
    const confirm = async (c) => {
      if (keyOf(c.id)) return fillForm(c);
      const key = await ask(c.id);
      show(() => [make("h2", t("hub.first", "First connection to {name}. Is this its key?", { name: c.name || c.id })), make("code", key, "hubKey"),
        line(t("hub.compare", "Compare it with the key that “hub join” printed on that computer.")),
        button(t("hub.yes", "Yes, connect"), "hubKeyYes", async () => { trust(c.id, key); fillForm(c); }), " ", button(t("hub.no", "No"), "hubKeyNo", async () => show(listing))]);
      document.getElementById("hubKeyNo").focus();   // No is the default
    };

    // The link leaves the address line at once, also in a tab that already shows the page. It waits in this tab's
    // own storage: the page's first visit reloads once (coi-serviceworker.js).
    const take = () => {
      if (!/^#hub=/.test(location.hash)) return false;
      const l = location.hash; history.replaceState(null, "", location.pathname + location.search);
      try { parse(l); } catch (e) { show(load() ? listing : () => [], e); return true; }
      sessionStorage.setItem(LINK, l); return true;
    };
    const begin = () => { if (link()) show(asking, root.WebTransport ? null : new HubError("noWebTransport")); else if (load()) look().catch(failed); };
    take(); begin();
    addEventListener("hashchange", () => { if (take()) begin(); });
    root.FreeRDPi18n?.onChange(draw);
  }
  const JOIN_OVER = ["used", "old", "unknown"];   // such a link will never work again
  const hubOf = (link) => { try { return parse(link).address; } catch (e) { return ""; } };
  // before anything else of the page runs: the code must not stay in the address line, or in a picture of it
  // (and the demos stay shut, as with a server's link: splash.js)
  if (/^#hub=/.test(location.hash)) { sessionStorage.setItem(LINK, location.hash); sessionStorage.setItem("freerdp-web-from-link", "1"); history.replaceState(null, "", location.pathname + location.search); }
  document.addEventListener("DOMContentLoaded", panel);
  root.FreeRDPHub = { join, leave, list, ask, trust, idOf, astray, socketClass, numbers };
})(window);
