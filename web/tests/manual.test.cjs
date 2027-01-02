// The manual (one booklet in each of four languages) and the solution book (five solutions in one book, in five:
// Traditional Chinese too) are files of this site, and manual.html leads to each of them
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {readdirSync, readFileSync} = require("node:fs");
const {join} = require("node:path");
const I = require("../i18n.js");
const web = join(__dirname, "..");
const read = (f) => readFileSync(join(web, f), "utf8");
const file = (l) => `freerdp-all-in-one-manual.${l}.pdf`;
const solution = (l) => `freerdp-all-in-one-solutions.${l}.pdf`;
const page = read("manual.html");

test("the booklets and nothing else, each a whole PDF that names no author and no folder", () => {
  const want = [...I.LANGS.map(file), ...[...I.LANGS, "zh-Hant"].map(solution)].sort();
  assert.deepEqual(readdirSync(join(web, "manual")).sort(), want);
  for (const f of want) {
    const s = readFileSync(join(web, "manual", f), "latin1");
    assert.ok(s.startsWith("%PDF-") && s.trimEnd().endsWith("%%EOF"), f);
    assert.ok(!/\/Author\s*\((?!\))|\/home\/|\/Users\//.test(s), f);
  }
});
test("each language: its booklet with the four parts named when the page is in it, and below when it is not", () => {
  const blocks = [...page.matchAll(/<(dl|p) class="manual(?:-other)?" lang="(en|zh-Hans|ja|fr)" data-i18n-only="([^"]+)"( hidden)?>([\s\S]*?)<\/\1>/g)];
  assert.equal(blocks.length, 8);
  for (const lang of I.LANGS) {
    const shown = blocks.filter((b) => b[3].split(" ").includes(lang));
    const links = shown.map((b) => [...b[5].matchAll(/href="manual\/([^"]*-manual[^"]*)"/g)].map((m) => m[1]));
    assert.equal(shown[0][1], "dl", lang);
    assert.equal(shown[0][5].match(/<dd><b>/g).length, 4, lang);
    assert.deepEqual(links, [lang, ...I.LANGS.filter((l) => l !== lang)].map((l) => [file(l)]), lang);
    // an English load runs no apply(): "hidden" is in the HTML on what English does not show
    for (const b of blocks) if (lang === "en") assert.equal(Boolean(b[4]), !shown.includes(b), b[0].slice(0, 80));
  }
});
test("the solution book: the page's language first, every other one below, Traditional Chinese always", () => {
  const blocks = [...page.matchAll(/<(dl|p) class="manual(?: solution|-other)" lang="([\w-]+)" data-i18n-only="([^"]+)"( hidden)?>([\s\S]*?)<\/\1>/g)];
  assert.equal(blocks.length, 9);
  for (const lang of I.LANGS) {
    const shown = blocks.filter((b) => b[3].split(" ").includes(lang));
    const links = shown.map((b) => b[5].match(/href="manual\/([^"]*solution[^"]*)"/)[1]);
    assert.equal(shown[0][1], "dl", lang);
    assert.deepEqual(links, [lang, ...I.LANGS.filter((l) => l !== lang), "zh-Hant"].map(solution), lang);
    // and each of the five solutions by a link of its own, to a place the book has
    const own = [...shown[0][5].matchAll(/href="manual\/([^"#]+)#(solution-\d)"/g)];
    assert.deepEqual(own.map((m) => m[2]), [1, 2, 3, 4, 5].map((n) => `solution-${n}`), lang);
    assert.ok(own.every((m) => m[1] === solution(lang)), lang);
    for (const b of blocks) if (lang === "en") assert.equal(Boolean(b[4]), !shown.includes(b), b[0].slice(0, 80));
  }
});
test("every page's menu has Manual between Safety and tunnels and Keyboard", () => {
  let n = 0;
  for (const f of readdirSync(web).filter((x) => x.endsWith(".html"))) {
    const nav = read(f).match(/<nav aria-label="Help"[\s\S]*?<\/nav>/);
    if (!nav) continue;
    n++;
    const at = [...nav[0].matchAll(/<a [^>]*href="(\w+\.html)"/g)].map((m) => m[1]), i = at.indexOf("manual.html");
    assert.deepEqual(at.slice(i - 1, i + 2), ["safety.html", "manual.html", "keyboard.html"], f);
  }
  assert.ok(n >= 10, `${n} pages`);
  assert.deepEqual([I.ZH, I.JA, I.FR].map((t) => t["nav.manual"]), ["手册", "マニュアル", "Manuel"]);
});
