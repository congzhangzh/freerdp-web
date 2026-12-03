// W3: what a server said last time, per saved host (server-memory.js), with RDP Kit Client's rules
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const M = require("../server-memory.js");
const H = require("../hosts.js");
const A = require("../abilities.js");

// the kit's shadow server's own list (its log, 20261203.2), HEVC turned off there
const CAN = "AV2 4:2:0 8-bit: libavm (software); AV2 4:4:4 8-bit: libavm (software); AV1 4:2:0 8-bit: libaom (software); " +
  "AV1 4:4:4 8-bit: libaom (software); HEVC 4:2:0 8-bit: Kvazaar (software, off); HEVC 4:4:4 10-bit: Kvazaar (software, off)";
const SCREENS = "1: 1280x800 at 0,0 (primary, shared); 2: 1024x768 at 0,0";
const host = (over = {}) => ({ ...H.blank("Lab"), host: "Gate.example:3390", ...over });
const DAY = Date.UTC(2026, 11, 3, 12), NEXT = DAY + 24 * 3600 * 1000;

test("a list is kept per host and address; the same list the same day is not written again", () => {
  const h = host();
  const m1 = M.remember(h, "abilities", CAN, DAY);
  assert.deepStrictEqual(m1, { server: "gate.example:3390", abilities: CAN, abilitiesAt: DAY });
  h.memory = m1;
  assert.strictEqual(M.remember(h, "abilities", CAN, DAY + 3600 * 1000), null, "the same list, the same day");
  assert.strictEqual(M.remember(h, "abilities", CAN, NEXT).abilitiesAt, NEXT, "the same list, the next day: its date");
  h.memory = M.remember(h, "screens", SCREENS, DAY);
  assert.deepStrictEqual(Object.keys(h.memory).sort(), ["abilities", "abilitiesAt", "screens", "screensAt", "server"]);
  // another address under the same host: no memory until that server speaks, then a new one
  const moved = { ...h, host: "other:3390" };
  assert.deepStrictEqual(M.entry(moved), {});
  assert.deepStrictEqual(M.forForm(moved), { abilities: null, screens: null });
  assert.deepStrictEqual(M.remember(moved, "screens", SCREENS, DAY), { server: "other:3390", screens: SCREENS, screensAt: DAY });
  assert.strictEqual(M.remember(host({ host: "" }), "screens", SCREENS, DAY), null, "no address, no memory");
  assert.strictEqual(M.remember(h, "screens", "x".repeat(2049), DAY), null, "longer than the client's own field");
});

test("hosts.js keeps the memory and the pick through storage, never anything else", () => {
  const store = new Map(), storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const h = host({ memory: { server: "gate.example:3390", abilities: CAN, abilitiesAt: DAY, screens: 42, junk: "x" }, serverScreens: [2, 2, 0, 17, 1, "3"] });
  H.save(storage, { selected: h.id, hosts: [h] });
  const back = H.load(storage).hosts[0];
  assert.deepStrictEqual(back.memory, { server: "gate.example:3390", abilities: CAN, abilitiesAt: DAY });
  assert.deepStrictEqual(back.serverScreens, [2, 1]);
  assert.ok(!JSON.stringify([...store.values()]).includes("password"));
  const plain = H.load({ getItem: () => JSON.stringify({ selected: "a", hosts: [{ id: "a", name: "x", host: "h" }] }) }).hosts[0];
  assert.ok(!("memory" in plain) && !("serverScreens" in plain), "a host without them stays as it was");
});

test("the marks beside Video's rows, as RDP Kit Client's (the PO's check of 20261203.1)", () => {
  const list = A.parseAbilities(CAN), said = (id, i444) => M.hintText(M.codecHint(id, i444, list), A.EN);
  assert.strictEqual(said("hevc", false), "this server had it off, last time");
  assert.strictEqual(said("av1", true), "this server could, last time");
  assert.strictEqual(said("av2", false), "this server could, last time");
  assert.strictEqual(said("h264", false), "this server couldn't, last time");
  assert.strictEqual(said("rfx", false), "");
  assert.strictEqual(said("progressive", false), "");
  const only420 = A.parseAbilities("AV1 4:2:0 8-bit: libaom (software)");
  assert.strictEqual(M.hintText(M.codecHint("av1", true, only420), A.EN), "this server: 4:2:0 only, last time");
  assert.strictEqual(M.hintText(M.codecHint("av1", true, []), A.EN), "this server couldn't, last time", "no video codec told");
});

test("the ticks under Server screens: the last list, then a picked number it did not tell", () => {
  const rows = M.screenTicks(A.parseScreens(SCREENS), [2, 3]);
  assert.deepStrictEqual(rows, [
    { number: 1, text: "1: 1280 × 800", primary: true, on: false },
    { number: 2, text: "2: 1024 × 768", primary: false, on: true },
    { number: 3, missing: true, on: true }]);
  assert.deepStrictEqual(M.pickNumbers([3, 1, 3, 0, 1.5, 16, 17]), [3, 1, 16]);
});

test("Automatic's note: the short marks, joined (the PO's words, 20261203)", () => {
  const list = A.parseAbilities(CAN);
  assert.strictEqual(M.autoList(list, A.EN), "AV2: could; AV1: could; HEVC: off; H.264: couldn't");
  assert.strictEqual(M.autoList(A.parseAbilities("AV1 4:4:4 8-bit: libaom (software)"), A.EN), "AV2: couldn't; AV1: 4:4:4 only; HEVC: couldn't; H.264: couldn't");
});
