// stamp-version.sh: one ?v=<version> on every page script and stylesheet, so a release loads one set
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { execFileSync } = require("node:child_process");
const script = path.join(__dirname, "..", "..", "stamp-version.sh");

test("every page script and the stylesheet get the version; coi-serviceworker.js keeps its URL; twice changes nothing", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "stamp-"));
  try {
    for (const f of fs.readdirSync(path.join(__dirname, ".."))) if (f.endsWith(".html")) fs.copyFileSync(path.join(__dirname, "..", f), path.join(d, f));
    execFileSync("bash", [script, d, "20261207.1"], { encoding: "utf-8" });
    const once = fs.readFileSync(path.join(d, "index.html"), "utf-8");
    execFileSync("bash", [script, d, "20261207.1"], { encoding: "utf-8" });
    assert.equal(fs.readFileSync(path.join(d, "index.html"), "utf-8"), once);
    const srcs = [...once.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(srcs.includes("app.js?v=20261207.1") && srcs.includes("engine.js?v=20261207.1"));
    assert.deepEqual(srcs.filter((s) => !s.endsWith("?v=20261207.1")), ["coi-serviceworker.js"]);
    assert.match(once, /<link rel="stylesheet" href="ui\.css\?v=20261207\.1">/);
    assert.throws(() => execFileSync("bash", [script, d, "1; rm -rf /"], { stdio: "pipe" }));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
