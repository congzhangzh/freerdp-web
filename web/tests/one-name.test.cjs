// index.html's scripts are classic ones: of two functions with one name in app.js the later wins without a word, and the
// tests, which take each function out by itself, don't see it. So: every top-level name of app.js is declared once.
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const names = (src) => [...src.matchAll(/^(?:(?:async\s+)?function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
const twice = (src) => { const n = names(src); return [...new Set(n.filter((x, i) => n.indexOf(x) !== i))]; };

test("app.js declares every top-level name once", () => {
  const src = fs.readFileSync(path.join(__dirname, "../app.js"), "utf8"); assert.ok(names(src).length > 300, `${names(src).length} names found`);
  assert.deepEqual(twice(src), []);
});
test("the check sees a double", () => assert.deepEqual(twice("function a() {}\nconst b = 1;\nasync function a(x) {}\n  const b = 2;\n"), ["a"]));
