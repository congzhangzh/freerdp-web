const {test} = require("node:test");
const assert = require("node:assert/strict");
const O = require("../options.js");
const K = require("../keyboard.js");
test("recommended settings: gfx with every codec, sound, clipboard, nothing else", () => {
  assert.deepEqual(O.resolve(O.DEFAULTS, ""), ["/gfx", "/sound", "+clipboard"]);
  assert.ok(O.isDefault({}));
});
test("video: Automatic is a bare /gfx; the presets name every codec", () => {
  assert.equal(O.resolve({codec: "auto"}, "")[0], "/gfx");
  assert.equal(O.resolve({codec: "bogus"}, "")[0], "/gfx");
  assert.equal(O.resolve({codec: "bandwidth"}, "")[0], "/gfx:AV2:i444,AV1:i444,AVC444,AVC420,progressive,RFX");
  // least CPU: H.264 4:2:0 (one stream), no AV2; AV1 4:2:0 first only with a hardware AV1 decoder
  assert.equal(O.resolve({codec: "cpu"}, "")[0], "/gfx:AVC420,progressive,RFX");
  assert.equal(O.resolve({codec: "cpu"}, "", {av1Hardware: true})[0], "/gfx:AV1:i420,AVC420,progressive,RFX");
});
test("video: the old AV1 choices become a Custom list that sends what they did (AV2 was on by default)", () => {
  for (const [old, av1] of [["av1-444", "i444"], ["av1-420", "i420"]]) {
    const s = O.normalize({codec: old});
    assert.equal(s.codec, "custom");
    assert.equal(O.resolve(s, "")[0], `/gfx:AV2:i444,AV1:${av1}`);
  }
});
test("video: a custom order is offered as it is, every ticked codec in the list's order", () => {
  const list = O.codecList([{id: "h264", on: true}, {id: "av2", on: true}, {id: "av1", on: true, i444: false}, {id: "rfx", on: true}]);
  assert.deepEqual(list.map((r) => r.id), ["h264", "av2", "av1", "rfx", "hevc", "progressive"]);   // the missing ones come last, off
  assert.deepEqual(O.offered(list).map((r) => [r.id, r.offered]),
    [["h264", true], ["av2", true], ["av1", true], ["rfx", true], ["hevc", false], ["progressive", false]]);
  // the order named is the client's order; AVC444 keeps AVC420 as its own fallback
  assert.equal(O.gfx(list), "/gfx:AVC444,AVC420,AV2:i444,AV1:i420,RFX");
  // in the newest-first order everything on is offered, as before
  assert.ok(O.offered(O.PRESETS.bandwidth()).every((r) => r.offered || !r.on));
  // nothing on: no /gfx at all (there is no "no codec" token), and noCodec says so; Extra options may still name one
  assert.equal(O.gfx(O.codecList([])), null);
  assert.ok(O.noCodec({codec: "custom", codecs: []}));
  assert.ok(!O.resolve({codec: "custom", codecs: []}, "").some((a) => /gfx/.test(a)));
  assert.ok(!O.noCodec({codec: "custom", codecs: [{id: "rfx", on: true}]}) && !O.noCodec({codec: "auto"}));
  assert.deepEqual(O.resolve({codec: "custom", codecs: []}, "/gfx:RFX").filter((a) => /gfx/.test(a)), ["/gfx:RFX"]);
  // only an HEVC this browser can't decode: nothing offered
  assert.ok(O.noCodec({codec: "custom", codecs: [{id: "hevc", on: true}]}, {hevc: {i420: false, i444: false}}));
  // his fault 2 (2026-12-12): an AV1 or AV2 that is off is simply not named, never "AV1:off"
  assert.equal(O.gfx(O.codecList([{id: "rfx", on: true}, {id: "av2", on: true}])), "/gfx:RFX,AV2:i444");
  for (const codec of ["bandwidth", "cpu", "custom"]) for (const env of [undefined, {av1Hardware: true, hevcHardware: true, hevc: {i420: true, i444: true}}])
    assert.ok(!/:off/.test(O.resolve({codec, codecs: [{id: "h264", on: true}]}, "", env).join(" ")), codec);
});
test("video: a codec below the first is the fallback, kept (HEVC, then AV1)", () => {
  const env = {hevc: {i420: true, i444: true, i420_10: true, i444_10: true}};
  const list = O.codecList([{id: "hevc", on: true, i444: false}, {id: "av1", on: true}]);
  assert.deepEqual(O.offered(list, env).filter((r) => r.offered).map((r) => r.id), ["hevc", "av1"]);
  assert.equal(O.gfx(list, env), "/gfx:HEVC:i420,AV1:i444");
  // where this browser decodes no HEVC, AV1 is what is left
  assert.equal(O.gfx(list, {hevc: {i420: false, i444: false}}), "/gfx:AV1:i444");
});
test("video: a stored list is cleaned, and Custom is the only choice that uses it", () => {
  const list = O.codecList([{id: "av1", on: true}, {id: "av1", on: false}, {id: "bogus", on: true}, null, {id: "rfx", on: "yes"}]);
  assert.deepEqual(list.map((r) => [r.id, r.on]), [["av1", true], ["rfx", false], ["av2", false], ["hevc", false], ["h264", false], ["progressive", false]]);
  assert.equal(O.resolve({codec: "custom", codecs: [{id: "rfx", on: true}]}, "")[0], "/gfx:RFX");
  assert.equal(O.resolve({codec: "auto", codecs: [{id: "rfx", on: true}]}, "")[0], "/gfx");
  assert.ok(O.isDefault({codecs: [{id: "rfx", on: true}]}));   // the list is not a change while Video is Automatic
  assert.deepEqual(O.resolve({codec: "bandwidth"}, "/gfx:AV1:i420").filter((a) => /gfx/.test(a)), ["/gfx:AV1:i420"]);   // extra options win
});
// the browser's answers, as app.js gives them (the client's own codec strings)
const HEVC_ALL = {hevc: {i420: true, i444: true, i420_10: true, i444_10: true}};
const HEVC_420 = {hevc: {i420: true, i444: false, i420_10: false, i444_10: false}};
const HEVC_NONE = {hevc: {i420: false, i444: false, i420_10: false, i444_10: false}};
test("HEVC: the bit depth goes in the client's tokens (release-20261201.1), Automatic names none", () => {
  const one = (r) => O.gfx(O.codecList([{id: "hevc", on: true, ...r}]), HEVC_ALL);
  assert.equal(one({}), "/gfx:HEVC:i444");
  assert.equal(one({i444: false}), "/gfx:HEVC:i420");
  assert.equal(one({bits: "10"}), "/gfx:HEVC:i444:10");
  assert.equal(one({i444: false, bits: "8"}), "/gfx:HEVC:i420:8");
  assert.equal(one({bits: "12"}), "/gfx:HEVC:i444");   // not a choice: Automatic
  // only HEVC keeps a bit depth; a stored one on another row is dropped
  assert.equal(O.codecList([{id: "av1", on: true, bits: "10"}])[0].bits, "auto");
  assert.equal(O.gfx(O.codecList([{id: "av1", on: true}, {id: "hevc", on: true, bits: "8"}, {id: "h264", on: true}]), HEVC_ALL),
    "/gfx:AV1:i444,HEVC:i444:8,AVC444,AVC420");
  // H.264 above HEVC: both offered, H.264 first
  assert.equal(O.gfx(O.codecList([{id: "h264", on: true}, {id: "hevc", on: true}]), HEVC_ALL), "/gfx:AVC444,AVC420,HEVC:i444");
});
test("HEVC: a form the browser says no to is never sent; not known yet, it is", () => {
  const list = (r) => O.codecList([{id: "hevc", on: true, ...r}, {id: "h264", on: true, i444: false}]);
  assert.equal(O.gfx(list({}), HEVC_NONE), "/gfx:AVC420");
  assert.ok(O.offered(list({}), HEVC_NONE)[0].missing);
  assert.equal(O.gfx(list({}), HEVC_420), "/gfx:AVC420");   // no 4:4:4 decoder
  assert.equal(O.gfx(list({i444: false}), HEVC_420), "/gfx:HEVC:i420,AVC420");
  // 10-bit it can't decode: the client would not start, so it goes as Automatic
  assert.equal(O.gfx(list({i444: false, bits: "10"}), HEVC_420), "/gfx:HEVC:i420,AVC420");
  assert.equal(O.gfx(list({i444: false, bits: "10"})), "/gfx:HEVC:i420:10,AVC420");   // no answers yet
  assert.equal(O.hevcDecodes(HEVC_NONE), false); assert.equal(O.hevcDecodes(HEVC_420), true);
  assert.equal(O.hevcDecodes({hevc: {i420: false, i444: null}}), null); assert.equal(O.hevcDecodes(undefined), null);
});
test("HEVC in the presets only where the browser decodes it (Least CPU: in hardware)", () => {
  const video = (codec, env) => O.resolve({codec}, "", env)[0];
  assert.equal(video("bandwidth", HEVC_ALL), "/gfx:AV2:i444,AV1:i444,HEVC:i444,AVC444,AVC420,progressive,RFX");
  assert.equal(video("bandwidth", HEVC_420), "/gfx:AV2:i444,AV1:i444,HEVC:i420,AVC444,AVC420,progressive,RFX");
  assert.equal(video("bandwidth", HEVC_NONE), "/gfx:AV2:i444,AV1:i444,AVC444,AVC420,progressive,RFX");
  assert.equal(video("cpu", {...HEVC_ALL, hevcHardware: true}), "/gfx:HEVC:i420,AVC420,progressive,RFX");
  assert.equal(video("cpu", {...HEVC_ALL, hevcHardware: true, av1Hardware: true}), "/gfx:AV1:i420,HEVC:i420,AVC420,progressive,RFX");
  assert.equal(video("cpu", HEVC_ALL), "/gfx:AVC420,progressive,RFX");
  // every preset row is in the server's order, so all that is on is offered
  for (const env of [HEVC_ALL, HEVC_420, {...HEVC_ALL, hevcHardware: true, av1Hardware: true}])
    for (const p of ["bandwidth", "cpu"]) assert.ok(O.offered(O.PRESETS[p](env), env).every((r) => r.offered || !r.on));
  // the Custom list a fresh page starts from has HEVC off: nobody's saved list changes
  assert.deepEqual(O.normalize({}).codecs.find((r) => r.id === "hevc"), {id: "hevc", on: false, i444: true, bits: "auto"});
});
test("the two priorities are opposite and never mixed", () => {
  const bw = O.resolve({strategy: "bandwidth"}, ""), sv = O.resolve({strategy: "server"}, "");
  assert.ok(bw.includes("/network:broadband-low") && bw.includes("+compression") && bw.includes("/compression-level:2"));
  assert.ok(sv.includes("/network:lan") && sv.includes("-compression"));
  assert.ok(!sv.some((a) => /broadband|compression-level|\+compression/.test(a)));
});
test("remote scale: automatic adds nothing, a number is sent as /scale-desktop, extra options win", () => {
  assert.ok(!O.resolve({scale: "auto"}, "").some((a) => /scale/.test(a)));
  assert.ok(O.resolve({scale: "100"}, "").includes("/scale-desktop:100"));
  assert.ok(O.resolve({scale: 150}, "").includes("/scale-desktop:150"));
  assert.ok(!O.resolve({scale: "300"}, "").some((a) => /scale/.test(a)));   // not offered: automatic
  assert.deepEqual(O.resolve({scale: "200"}, "/scale:140").filter((a) => /scale/.test(a)), ["/scale:140"]);
  assert.ok(!O.isDefault({scale: "100"}));
});
test("microphone: off by default, /microphone when on, extra options win", () => {
  assert.ok(!O.resolve({}, "").some((a) => /microphone/.test(a)));
  assert.ok(O.resolve({mic: true}, "").includes("/microphone"));
  assert.ok(!O.resolve({mic: "yes"}, "").includes("/microphone"));   // only a real true turns it on
  assert.deepEqual(O.resolve({mic: true}, "/microphone:format:1").filter((a) => /microphone/.test(a)), ["/microphone:format:1"]);
  assert.deepEqual(O.overridden("/mic"), ["mic"]);
  assert.ok(!O.isDefault({mic: true}));
});
test("off switches", () => {
  const a = O.resolve({audio: false, clipboard: false}, "");
  assert.ok(a.includes("/audio-mode:2") && a.includes("-clipboard") && !a.includes("/sound"));
});
test("extra options win over generated options of the same kind, and come last", () => {
  const a = O.resolve({codec: "av1-444", strategy: "server"}, "/gfx:AV1:i420 /compression-level:1 /bpp:16");
  assert.deepEqual(a, ["/sound", "+clipboard", "/network:lan", "/gfx:AV1:i420", "/compression-level:1", "/bpp:16"]);
  assert.deepEqual(O.overridden("-sound +clipboard:off /network:auto"), ["audio", "clipboard", "network"]);
  assert.deepEqual(O.overridden("/gfx-h264 /soundx"), []);   // other options that only start the same
});
test("keyboard: mstsc keys only in the mstsc profile, only with Ctrl + Alt", () => {
  const ev = (code, mods = {ctrlKey: true, altKey: true}) => ({code, key: code, ...mods});
  assert.equal(K.action("freerdp", ev("Home")), null);
  assert.equal(K.action("mstsc", ev("Pause")), "fullscreen");
  assert.equal(K.action("mstsc", {code: "Pause", key: "Cancel", ctrlKey: true, altKey: true}), "fullscreen");
  assert.equal(K.action("mstsc", ev("Home")), "toolbar");
  assert.equal(K.action("mstsc", ev("End")), "ctrl-alt-del");
  assert.equal(K.action("mstsc", ev("End", {ctrlKey: true})), null);
  assert.equal(K.action("mstsc", {...ev("End"), repeat: true}), null);
});

test("all screens: separate monitors by default, one wide desktop on request, no FreeRDP option", () => {
  assert.equal(O.normalize({}).screens, "separate");
  assert.equal(O.normalize({ screens: "span" }).screens, "span");
  assert.equal(O.normalize({ screens: "mirror" }).screens, "separate");   // not offered
  assert.deepEqual(O.resolve({ screens: "span" }, ""), O.resolve(O.DEFAULTS, ""));
});
