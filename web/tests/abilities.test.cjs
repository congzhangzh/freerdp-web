// What each end can (web/abilities.js), from the strings and numbers a client exports, in the SDL
// overlay's words. The server's lines are the kit's shadow 20261203.2's, as a browser read them.
const test = require("node:test");
const assert = require("node:assert");
const A = require("../abilities.js");

const SHADOW = "AV2 4:2:0 8-bit: libavm (software); AV2 4:4:4 8-bit: libavm (software); AV1 4:2:0 8-bit: libaom (software); " +
  "AV1 4:4:4 8-bit: libaom (software); HEVC 4:2:0 8-bit: Kvazaar (software, off); HEVC 4:4:4 8-bit: Kvazaar (software, off); " +
  "HEVC 4:2:0 10-bit: Kvazaar (software, off); HEVC 4:4:4 10-bit: Kvazaar (software, off)";
const SCREENS = "1: 1280x800 at 0,0 (primary, shared); 2: 1024x768 at 0,0";
// a reading of a session where the server told everything and the browser decoded AV1 4:4:4
const told = { SERVER_ABILITIES_UPDATES: 1, SERVER_ABILITIES_COUNT: 8, SERVER_SCREENS_UPDATES: 1, SERVER_SCREENS_COUNT: 2, SERVER_SCREENS_LIST: 1,
  SERVER_ENCODER_CHROMA: 444, SERVER_ENCODER_BIT_DEPTH: 8, SERVER_ENCODER_HARDWARE: 1, SERVER_GFX_PERIODS: 1, RDPGFX_CODECID_AV1_PICTURES: 12 };
const strs = { SERVER_ABILITIES: SHADOW, SERVER_SCREENS: SCREENS, SERVER_ENCODER_CODEC: "AV1", SERVER_ENCODER: "libaom", SERVER_CONNECTION_ID: "00ab00cd00ef0012" };
// a browser that decodes H.264 and HEVC 4:2:0 8-bit in hardware, AV1 by WebCodecs in software
const env = { decodes: (c) => /^(avc1|hvc1\.1\.|av01)/.test(c), hardware: (c) => /^(avc1|hvc1)/.test(c), av2: true };
const decoderOf = (codec, chroma, tr = A.EN) => (codec === "AV1" ? A.dav1d(tr) : A.webCodecs(true, tr));

test("the server's list: each entry, off ones kept, what can't be read left out", () => {
  const list = A.parseAbilities(SHADOW + "; nonsense; AV1 4:2:2 8-bit: x (software); VVC 4:2:0 12-bit: y (hardware)");
  assert.strictEqual(list.length, 8);
  assert.deepStrictEqual(list[0], { codec: "AV2", chroma: 420, depth: 8, backend: "libavm", hardware: "software", off: false });
  assert.deepStrictEqual(list[7], { codec: "HEVC", chroma: 444, depth: 10, backend: "Kvazaar", hardware: "software", off: true });
  // the server's own form back, off too
  assert.strictEqual(list.map((a) => A.abilityText(a)).join("; "), SHADOW);
  assert.deepStrictEqual(A.parseAbilities("H.264 4:2:0 8-bit: VideoToolbox (hardware)")[0].codec, "H.264");
  assert.deepStrictEqual(A.parseAbilities(""), []);
  assert.deepStrictEqual(A.parseAbilities(undefined), []);
});

test("the server's screens: number, size, place, primary and shown; bad entries left out", () => {
  const s = A.parseScreens(SCREENS + "; 3: 800x600 at -800,-10 (shared); 17: 1x1 at 0,0; 4: 9x9 at 0,0 (odd)");
  assert.deepStrictEqual(s, [
    { number: 1, width: 1280, height: 800, left: 0, top: 0, primary: true, shared: true },
    { number: 2, width: 1024, height: 768, left: 0, top: 0, primary: false, shared: false },
    { number: 3, width: 800, height: 600, left: -800, top: -10, primary: false, shared: true }]);
});

test("this browser: H.264 and HEVC where WebCodecs says so, AV1 always (dav1d), AV2 with libavm", () => {
  const can = A.browserCan(env).map((b) => A.browserText(b, A.EN));
  assert.deepStrictEqual(can, [
    "H.264 4:2:0 8-bit: WebCodecs (hardware, as the browser reports)",
    "H.264 4:4:4 8-bit: WebCodecs (hardware, as the browser reports)",
    "HEVC 4:2:0 8-bit: WebCodecs (hardware, as the browser reports)",
    "AV1 4:2:0 8-bit: WebCodecs (software), dav1d as the fallback",
    "AV1 4:4:4 8-bit: WebCodecs (software), dav1d as the fallback",
    "AV2 4:2:0 8-bit: libavm (software, in this page)",
    "AV2 4:4:4 8-bit: libavm (software, in this page)"]);
  // no WebCodecs at all, no AV2 in the client: dav1d only
  const bare = A.browserCan({ decodes: () => false, hardware: () => null, av2: false }).map((b) => A.browserText(b, A.EN));
  assert.deepStrictEqual(bare, ["AV1 4:2:0 8-bit: dav1d (software, in this page)", "AV1 4:4:4 8-bit: dav1d (software, in this page)"]);
  // an answer still coming says so
  assert.match(A.browserText(A.browserCan({ decodes: () => true, hardware: () => null, av2: false })[0], A.EN), /checking…/);
});

test("Info's rows: the live pair, the server's list with what this browser can't, the browser's, the screens", () => {
  const rows = A.rows(told, strs, { browser: A.browserCan(env), decoderOf, seconds: 20 });
  const get = (k) => rows.find(([l]) => l === k)?.[1];
  assert.strictEqual(get("Live"), "AV1 4:4:4 8-bit: libaom (software) » dav1d (software, in this page)");
  const can = get("This server can").split("\n");
  assert.strictEqual(can.length, 8);
  assert.strictEqual(can[0], "AV2 4:2:0 8-bit: libavm (software)");
  // HEVC 4:2:0 8-bit decodes here, the others don't
  assert.strictEqual(can[4], "HEVC 4:2:0 8-bit: Kvazaar (software, off)");
  assert.strictEqual(can[5], "HEVC 4:4:4 8-bit: Kvazaar (software, off) · not this browser");
  assert.strictEqual(get("This browser can").split("\n").length, 7);
  assert.strictEqual(get("Server screens"), "1: 1280 × 800 at 0,0 · primary · shown\n2: 1024 × 768 at 0,0 · not shown");
  assert.strictEqual(get("Screen pick"), undefined);
  const picked = A.rows({ ...told, SERVER_PICK_LIST: 2, SERVER_PICK_RESULT: 4 }, strs, { browser: [], decoderOf });
  assert.strictEqual(picked.find(([l]) => l === "Screen pick")[1], "list 2: this server can't change its screens live");
});

test("before a picture the pair says so; before the encoder is named there is none", () => {
  assert.strictEqual(A.livePair({ ...told, RDPGFX_CODECID_AV1_PICTURES: 0 }, strs, decoderOf), "AV1 4:4:4 8-bit: libaom (software) » no picture yet");
  assert.strictEqual(A.livePair(told, { ...strs, SERVER_ENCODER_CODEC: "" }, decoderOf), "");
  // H.264 4:4:4: AVC444v2's counters when they decoded more
  const h = { ...told, SERVER_ENCODER_CHROMA: 444, RDPGFX_CODECID_AVC444v2_PICTURES: 3 };
  assert.match(A.livePair(h, { ...strs, SERVER_ENCODER_CODEC: "H.264", SERVER_ENCODER: "x264" }, decoderOf), /x264 \(software\) » WebCodecs/);
});

test("a server that doesn't tell: said once it is clear, never before", () => {
  const none = { SERVER_ABILITIES_UPDATES: 0, SERVER_GFX_PERIODS: 0 };
  const row = (now, s, seconds) => A.rows(now, s, { browser: [], decoderOf, seconds }).find(([l]) => l === "This server can")?.[1];
  // a FreeRDP server with the channel, still probing: nothing yet
  assert.strictEqual(row(none, { SERVER_CONNECTION_ID: "1" }, 30), undefined);
  // the channel reported, no list: an older FreeRDP server
  assert.strictEqual(row({ ...none, SERVER_GFX_PERIODS: 1 }, { SERVER_CONNECTION_ID: "1" }, 6), "this server doesn't tell its abilities");
  // no channel at all (xrdp): after the wait only
  assert.strictEqual(row(none, {}, A.WAIT_SECONDS - 1), undefined);
  assert.strictEqual(row(none, {}, A.WAIT_SECONDS), "this server doesn't tell its abilities (no statistics channel)");
  // told an empty list: no video codec
  assert.strictEqual(row({ SERVER_ABILITIES_UPDATES: 1 }, { SERVER_ABILITIES: "" }, 1), "no video codec");
  // a client without the names: no rows at all
  assert.deepStrictEqual(A.rows({}, {}, { browser: [], decoderOf }), []);
  assert.strictEqual(A.server({}, {}), null);
});

test("server(): what a driver of the page reads (freerdpWeb.server)", () => {
  const s = A.server(told, strs);
  assert.strictEqual(s.abilities.length, 8);
  assert.strictEqual(s.screens.length, 2);
  assert.strictEqual(s.screensList, 1);
  assert.deepStrictEqual(s.encoder, { codec: "AV1", backend: "libaom", chroma: 444, depth: 8, hardware: false });
  assert.strictEqual(s.pick, null);
  const early = A.server({ SERVER_ABILITIES_UPDATES: 0, SERVER_SCREENS_UPDATES: 0 }, {});
  assert.deepStrictEqual([early.abilities, early.screens, early.encoder], [null, null, null]);
});

test("the console: each line once, the lists again when a new one comes, the pair on a change", () => {
  const lines = A.logger(), opts = { browser: A.browserCan(env), decoderOf, seconds: 3 };
  const first = lines(told, strs, opts);
  assert.strictEqual(first.length, 4);
  assert.match(first[0], /^this browser can: H\.264 4:2:0 8-bit: WebCodecs/);
  assert.strictEqual(first[1], "page has the server's abilities (8): " + SHADOW);
  assert.strictEqual(first[2], "page has the server's screens (list 1, 2): 1: 1280x800 at 0,0 primary shown; 2: 1024x768 at 0,0");
  assert.strictEqual(first[3], "live: AV1 4:4:4 8-bit: libaom (software) → dav1d (software, in this page)");
  assert.deepStrictEqual(lines(told, strs, opts), []);
  const next = lines({ ...told, SERVER_SCREENS_UPDATES: 2, SERVER_SCREENS_LIST: 2, SERVER_ENCODER_CHROMA: 420 }, strs, opts);
  assert.deepStrictEqual(next.map((l) => l.split(":")[0]), ["page has the server's screens (list 2, 2)", "live"]);
  // the browser's line waits for the browser's answers: whether it decodes, and how
  for (const pending of [{ ...env, hardware: () => null }, { ...env, decodes: (c) => (c.startsWith("hvc1") ? null : env.decodes(c)) }]) {
    const can = A.browserCan(pending);
    assert.strictEqual(can.pending, true);
    assert.ok(!A.logger()(told, strs, { ...opts, browser: can }).some((l) => l.startsWith("this browser can")));
  }
  assert.strictEqual(A.browserCan(env).pending, false);
  // nor the pair while the browser's answer for its decoder is out
  const checking = (codec, chroma, tr = A.EN) => A.webCodecs(null, tr);
  assert.ok(!A.logger()(told, strs, { ...opts, decoderOf: checking }).some((l) => l.startsWith("live")));
  // no pair before a picture
  assert.ok(!A.logger()({ ...told, RDPGFX_CODECID_AV1_PICTURES: 0 }, strs, opts).some((l) => l.startsWith("live")));
});

test("the console stays English on a translated page; Info follows the page's language", () => {
  globalThis.FreeRDPi18n = { t: (key, text) => (key === "abilities.serverCan" ? "此服务器可以" : key === "abilities.software" ? "软件" : text) };
  try {
    const rows = A.rows(told, strs, { browser: A.browserCan(env), decoderOf: (c, ch, tr) => A.dav1d(tr), seconds: 20 });
    const can = rows.find(([l]) => l === "此服务器可以")[1];
    assert.match(can, /libavm \(软件\)/);
    const log = A.logger()(told, strs, { browser: A.browserCan(env), decoderOf: (c, ch, tr) => A.dav1d(tr) });
    assert.ok(log.every((l) => !/软件/.test(l)), log.join("\n"));
  } finally { delete globalThis.FreeRDPi18n; }
});

test("the server's brackets in the language's own form (zh: full-width, its comma)", () => {
  const zh = { "abilities.software": "软件", "abilities.hardware": "硬件", "abilities.off": "已关闭", "abilities.join": "，", "abilities.backend": "{backend}（{how}）" };
  globalThis.FreeRDPi18n = { t: (key, text, vars) => (key in zh ? zh[key].replace(/\{(\w+)\}/g, (m, v) => (vars && v in vars ? vars[v] : m)) : text) };
  try {
    const [a, b] = A.parseAbilities("AV1 4:2:0 8-bit: libaom (software); HEVC 4:2:0 8-bit: Kvazaar (hardware, off)");
    assert.strictEqual(A.abilityText(a), "AV1 4:2:0 8-bit: libaom（软件）");
    assert.strictEqual(A.abilityText(b), "HEVC 4:2:0 8-bit: Kvazaar（硬件，已关闭）");
    assert.strictEqual(A.abilityText(b, A.EN), "HEVC 4:2:0 8-bit: Kvazaar (hardware, off)");
  } finally { delete globalThis.FreeRDPi18n; }
});

test("W2: the screen picker asks once per list, with that list's ids, as the SDL client's", () => {
  const two = (shared) => [{ number: 1, width: 1280, height: 800, left: 0, top: 0, primary: true, shared: shared.includes(1) },
    { number: 2, width: 1024, height: 768, left: 0, top: 0, primary: false, shared: shared.includes(2) }];
  const p = A.screenPicker([2]);
  assert.deepStrictEqual(A.toggled([1, 2], 1), [2]);
  assert.strictEqual(A.toggled([2], 2), null);
  const s1 = p.onList(1, two([1, 2]));
  assert.deepStrictEqual(s1.ids, [1]);
  assert.match(s1.lines[0], /asking for the server's screens 2 of list 1 \(it shows 1, 2\)/);
  assert.deepStrictEqual(p.onList(1, two([1, 2])).ids, [], "a list is looked at once");
  p.noteSent(5, 0);
  assert.strictEqual(p.state().state, "asking");
  assert.deepStrictEqual(p.onResult(1, 0), []);
  const s2 = p.onList(2, two([2]));
  assert.deepStrictEqual(s2.ids, []);
  assert.match(s2.lines[0], /showing the server's screens 2/);
  assert.strictEqual(p.state().state, "done");
  assert.strictEqual(A.pickStateText(p.state(), A.EN), "");
});

test("W2: refusals stop the asking, with the reason; no answer is said once", () => {
  const one = [{ number: 1, width: 800, height: 600, left: 0, top: 0, primary: true, shared: true }, { number: 2, width: 800, height: 600, left: 800, top: 0, primary: false, shared: false }];
  const p = A.screenPicker([2]);
  p.onList(1, one); p.noteSent(0, 0);
  assert.match(p.onResult(1, 4)[0], /not asking again: this server can't change its screens live/);
  assert.deepStrictEqual(p.onList(2, one).ids, [], "stopped: no more picks");
  assert.strictEqual(A.pickStateText(p.state(), A.EN), "stopped asking: this server can't change its screens live");
  const q = A.screenPicker([2]);
  q.onList(1, one); q.noteSent(3, 7);
  assert.deepStrictEqual(q.onTick(12, 7), []);
  assert.match(q.onTick(13, 7)[0], /did not answer the pick of list 1 in 10 s/);
  assert.deepStrictEqual(q.onTick(20, 7), []);
  assert.strictEqual(q.state().state, "noAnswer");
  const r = A.screenPicker([2]);
  r.onList(1, one); r.noteSent(0, 0);
  for (let n = 2; n <= 3; n++) { r.onResult(n - 1, 0); assert.deepStrictEqual(r.onList(n, one).ids, [1]); }
  const last = r.onList(4, one);
  assert.deepStrictEqual(last.ids, []);
  assert.match(last.lines[0], /did not show 2 after 3 asks, it shows 1; not asking again/);
});

// the PO's check of 20261203.5: zh and ja join the decoder and its fallback with their own comma
test("this browser in Chinese and Japanese: the AV1 fallback joined with the language's comma", () => {
  global.window = global.window ?? {};
  require("../i18n.js");
  const i18n = globalThis.FreeRDPi18n, tr = (k, text, vars) => i18n.t(k, text, vars);
  for (const [lang, want] of [["zh", "，备用：dav1d"], ["ja", "、"], ["en", ", dav1d as the fallback"]]) {
    i18n.set(lang);
    const av1 = A.browserCan(env).map((b) => A.browserText(b, tr)).find((x) => x.startsWith("AV1 4:2:0"));
    assert.ok(av1.includes(want) && (lang === "en" || !av1.includes(", ")), `${lang}: ${av1}`);
  }
  i18n.set("en");
});
