// node --test web/tests/same-pixels.test.cjs: the page knows its own picture again, without a function call for each byte
"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");

// the page's app.js in the small browser that bridge.test.cjs makes
function page() {
  const src = fs.readFileSync(path.join(__dirname, "bridge.test.cjs"), "utf-8"), fixture = src.slice(0, src.indexOf('\ntest("'));
  return new Function("require", "__dirname", fixture + "\nreturn fixture();")(require, __dirname);
}
const { context } = page(), same = (a, b) => context.sameBytes(a, b);
const bytes = (n) => Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 255);
// the same bytes in an array that begins `at` bytes into its buffer, with other bytes around it
const shifted = (a, at) => { const all = new Uint8Array(at + a.length + 5).fill(0xee); all.set(a, at); return all.subarray(at, at + a.length); };
const changed = (a, i) => { const c = a.slice(); c[i] ^= 1; return c; };

test("equal, and one byte different at every place, for lengths around a multiple of four", () => {
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 40, 41, 42, 43]) {
    const a = bytes(n); assert.equal(same(a, a.slice()), true, `${n} bytes`);
    for (let i = 0; i < n; i++) assert.equal(same(a, changed(a, i)), false, `${n} bytes, byte ${i} different`);
  }
  assert.equal(same(new Uint8Array(0), new Uint8Array(0)), true);
});
test("arrays that begin anywhere in their buffers", () => {
  const a = bytes(43);
  for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) {
    assert.equal(same(shifted(a, x), shifted(a, y)), true, `begin at ${x} and ${y}`);
    for (const i of [0, 21, 42]) assert.equal(same(shifted(a, x), shifted(changed(a, i), y)), false, `begin at ${x} and ${y}, byte ${i} different`);
  }
});
test("different lengths are different, whichever is longer", () => {
  const a = bytes(44);
  for (const n of [0, 1, 40, 43]) { assert.equal(same(a, a.slice(0, n)), false); assert.equal(same(a.slice(0, n), a), false); }
});
test("the page's own picture is known again, another one is not, and no byte costs a call", async () => {
  const f = page(), dib = bytes(40 + 64 * 64 * 4); let calls = 0;
  f.context.own = dib;
  vm.runInContext("blobToDib = async () => own.slice();", f.context);
  const every = Uint8Array.prototype.every; Uint8Array.prototype.every = function (g, t) { return every.call(this, (...a) => { calls++; return g.apply(t, a); }); };
  try {
    assert.equal(await f.context.wroteItself({ text: "", png: {} }, "", dib.slice()), true);
    assert.equal(await f.context.wroteItself({ text: "", png: {} }, "", changed(dib, dib.length - 1)), false);
    assert.equal(await f.context.wroteItself({ text: "", png: {} }, "", dib.slice(0, -4)), false);
  } finally { Uint8Array.prototype.every = every; }
  assert.equal(calls, 0);
});
