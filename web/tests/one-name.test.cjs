// index.html's scripts are classic ones and share one room of names: of two functions with one name the later wins without a
// word, and the tests, which take each function out by itself, don't see it. So: every top-level name is declared once, in
// all of them together.
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const web = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const names = (src) => [...src.matchAll(/^(?:(?:async\s+)?function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
const twice = (files) => { const at = new Map(); for (const [f, src] of files) for (const n of names(src)) at.set(n, [...(at.get(n) ?? []), f]); return [...at].filter(([, f]) => f.length > 1); };

test("index.html's scripts declare every top-level name once, all together", () => {
  const scripts = [...web("index.html").matchAll(/<script\b[^>]*\bsrc="([^":]+\.js)"/g)].map((m) => m[1]);
  assert.ok(scripts.includes("app.js") && scripts.includes("wt-shim.js") && scripts.length > 20, scripts.join(" "));
  const files = scripts.map((f) => [f, web(f)]); assert.ok(files.reduce((n, [, s]) => n + names(s).length, 0) > 300);
  assert.deepEqual(twice(files), []);
});
test("the check sees a double, in one file and between two", () => {
  assert.deepEqual(twice([["a.js", "function a() {}\nconst b = 1;\nasync function a(x) {}\n  const b = 2;\n"], ["b.js", "let b;\n"]]), [["a", ["a.js", "a.js"]], ["b", ["a.js", "b.js"]]]);
});
