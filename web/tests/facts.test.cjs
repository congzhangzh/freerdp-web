// The README and the pages say what docs/facts.json says: the ports, the commands, which server a
// browser reaches directly, the names in use (2026-12-22: the page and README were misleading)
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {readdirSync, readFileSync} = require("node:fs");
const {join} = require("node:path");
const I = require("../i18n.js");
const root = join(__dirname, "../..");
const read = (f) => readFileSync(join(root, f), "utf8");
const facts = JSON.parse(read("docs/facts.json"));
const pages = readdirSync(join(root, "web")).filter((f) => /\.(html|js)$/.test(f)).map((f) => "web/" + f);
const docs = readdirSync(join(root, "docs")).filter((f) => f.endsWith(".md")).map((f) => "docs/" + f);
const TABLES = {zh: I.ZH, ja: I.JA, fr: I.FR};
// the text from one mark to the next; both must be there, once
const between = (text, from, to) => {
  assert.equal(text.split(from).length, 2, from); const i = text.indexOf(from), j = text.indexOf(to, i + from.length);
  assert.ok(j > i, to); return [text.slice(0, i) + text.slice(j), text.slice(i, j)];
};

test("the commands are written as in the facts, everywhere they stand", () => {
  for (const [name, c] of Object.entries(facts.commands)) for (const f of c.in) assert.ok(read(f).includes(c.line), `${f} lacks ${name}: ${c.line}`);
  // and no other form of the server's install or link
  const known = new Set(Object.values(facts.commands).map((c) => c.line));
  for (const f of ["README.md", "web/safety.html", "web/server.js"])
    for (const [line] of read(f).matchAll(/uvx rdp-kit-(?:server|client)(?: [\w.=:-]+)*/g))
      assert.ok(known.has(line) || line === "uvx rdp-kit-server uninstall" || [...known].some((k) => line.startsWith(k + " ") && !/--/.test(line.slice(k.length))), `${f}: ${line}`);
});
test("README: 3389 only in the xrdp part, 3390 only in the gateway parts", () => {
  const [rest, xrdp] = between(read("README.md"), "\n## xrdp, through SSH and websockify", "\n## Working on the page");
  assert.ok(xrdp.includes(String(facts.xrdpPort)));
  assert.ok(!rest.includes(String(facts.xrdpPort)), "3389 outside the xrdp part");
  const [rest2, gateway] = between(rest, "\n### A Windows PC or a Mac", "\n### xrdp and other");
  assert.ok(gateway.includes(String(facts.gatewayPort)));
  assert.ok(!rest2.includes(String(facts.gatewayPort)), "3390 outside the gateway parts");
  assert.ok(rest2.indexOf(String(facts.port)) > 0, "our port first");
});
test("Safety and tunnels: the direct way first, then the gateway, xrdp folded", () => {
  const s = read("web/safety.html"), [open] = between(s, '<details class="panel" id="xrdp">', '<h2 data-i18n="safety.ssh">');
  const at = ['id="linux"', 'id="gateway"', 'id="xrdp"'].map((id) => s.indexOf(id));
  assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2], String(at));
  const noTable = open.replace(/<table>[\s\S]*?<\/table>/, "");
  assert.ok(!noTable.includes(String(facts.xrdpPort)), "3389 outside xrdp and the table of ports");
});
test("an old name stands only where the page says it is old", () => {
  const allowed = { "web/release-notes.html": /./, "web/i18n.js": /"cli\.renamed"/, "web/server.js": /cli\.renamed|const MOVED|once freerdp-tk|old #freerdp-tk/ };
  for (const f of ["README.md", ...pages, ...docs]) read(f).split("\n").forEach((l, i) => {
    for (const old of facts.oldNames) assert.ok(!l.includes(old) || allowed[f]?.test(l), `${f}:${i + 1} ${old}`);
  });
});
// "no gateway" is true for FreeRDP's server on Linux and for the installed app (its own TCP) only
test("whoever says no gateway is needed says where: Linux, or the installed app", () => {
  const NONE = {
    en: /no gateway|needs none|need(s)? no (gateway|tunnel)|without a gateway/i,
    zh: /(不需要|无需|不经过?|不用)网关/, ja: /ゲートウェイ(は|も)?(不要|使いません|要りません)|ゲートウェイを使わず/,
    fr: /(sans|pas de|ni de|pas besoin de) passerelle/i,
  };
  const WHERE = /Linux|installed app|desktop app|Isolated Web App|direct_?TCP|已安装的应用|桌面应用|隔离 Web 应用|IWA|インストール|デスクトップアプリ|application (installée|de bureau)|直接用 TCP|TCP[^。]*直接|直连 TCP|直接 TCP|TCP direct|Direct TCP/i;
  for (const [lang, table] of Object.entries(TABLES)) for (const [k, v] of Object.entries(table))
    if (NONE[lang].test(v)) assert.ok(WHERE.test(v), `${lang} ${k}: ${v}`);
  for (const f of pages.filter((f) => !/release-notes|i18n|story/.test(f)).concat("README.md")) {
    const text = read(f).replace(/^\s*(\/\/|\*).*$/gm, "").replace(/\s+/g, " ");
    for (const m of text.matchAll(new RegExp(NONE.en, "gi"))) {
      const around = text.slice(Math.max(0, m.index - 330), m.index + 330);
      assert.ok(WHERE.test(around) || /log\(/.test(around), `${f}: …${text.slice(Math.max(0, m.index - 80), m.index + 60)}…`);
    }
  }
});
test("README says when the commands were last run, and with which server and desktop app", () => {
  const { date, server, client } = facts.lastRun; for (const v of [server, client]) assert.match(v, /^\d{8}\.\d+$/);
  const day = new Date(date + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  assert.ok(read("README.md").replace(/\s+/g, " ").includes(`On Linux we last ran them on ${day}, with server ${server} and desktop app ${client}.`));
});
