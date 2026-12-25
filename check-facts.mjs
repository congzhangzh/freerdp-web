// check-facts.mjs: docs/facts.json against what uvx brings today, PyPI's newest server and desktop app (needs the network; CI runs it):
//   node check-facts.mjs
// Fails when one of them is newer than the one the README's commands were last run with: run them again,
// then set lastRun in docs/facts.json and the README's line.
import { readFileSync } from "node:fs";
const facts = JSON.parse(readFileSync(new URL("docs/facts.json", import.meta.url), "utf8")), num = (v) => v.split(".").map(Number);
let older = false;
for (const [what, name] of [["server", "rdp-kit-server"], ["client", "rdp-kit-client"]]) {
  const r = await fetch(`https://pypi.org/pypi/${name}/json`);
  if (!r.ok) { console.error(`${name} on PyPI: HTTP ${r.status}`); process.exit(2); }
  const latest = (await r.json()).info.version, ran = facts.lastRun[what], [a, b] = [num(ran), num(latest)], old = a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  console.log(`${old ? "FAIL" : "PASS"}  the README's commands were last run with ${name} ${ran}; PyPI has ${latest}`); older ||= old;
}
process.exit(older ? 1 : 0);
