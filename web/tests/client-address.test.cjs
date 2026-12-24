// node --test web/tests/client-address.test.cjs: a page never starts another release's client
"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");

// the client's script and its binary come as one set: both addresses end with the page's version
const WEB = path.join(__dirname, "..");
function engine(src, jspi) {
  const added = [], window = {}, wasm = jspi ? { Suspending: 1 } : {};
  const document = { currentScript: { src }, createElement: () => ({}), body: { appendChild: (s) => { added.push(s.src); s.onload(); } } };
  vm.runInNewContext(fs.readFileSync(path.join(WEB, "engine.js"), "utf-8"), { window, document, WebAssembly: wasm, URL, URLSearchParams, location: { search: "" }, console });
  const line = fs.readFileSync(path.join(WEB, "app.js"), "utf-8").match(/^  locateFile: (.+),$/m);
  assert.ok(line, "app.js tells the client where its binary is");
  return { added, binary: vm.runInNewContext(line[1], { window })("sdl-freerdp.wasm", "https://example.org/web/" + (jspi ? "jspi/" : "")) };
}
test("the client's binary carries the same version as its script, both builds; a page without one asks for the plain file", () => {
  const src = "https://example.org/web/engine.js?v=20261207.1";
  assert.deepEqual(engine(src, true), { added: ["jspi/sdl-freerdp.js?v=20261207.1"], binary: "https://example.org/web/jspi/sdl-freerdp.wasm?v=20261207.1" });
  assert.deepEqual(engine(src, false), { added: ["sdl-freerdp.js?v=20261207.1"], binary: "https://example.org/web/sdl-freerdp.wasm?v=20261207.1" });
  assert.equal(engine("https://example.org/web/engine.js", true).binary, "https://example.org/web/jspi/sdl-freerdp.wasm");
});
