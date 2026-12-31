const {test} = require("node:test");
const assert = require("node:assert/strict");
const G = require("../demo-groups.js");
const {groups} = require("./fixtures/demo-groups.json");   // the kit's list: six groups, four languages
const ids = groups.flatMap((g) => G.SIDES.flatMap((s) => g[s] || [])).map((d) => d.id).filter(Boolean);
const video = (id) => ({ id, title: id, caption: "", src: `demo/${id}.mp4`, poster: `demo/${id}.jpg` });
const demo = (over) => ({ videos: ids.map(video), groups, ...over });
const at = (id) => ids.indexOf(id);

test("the kit's list: six groups, at most six demos in a row, names of at most three words, four languages", () => {
  assert.equal(groups.length, 6);
  assert.equal(new Set(ids).size, ids.length);
  for (const g of groups) for (const x of [g, ...G.SIDES.flatMap((s) => g[s] || [])]) for (const l of ["zh", "ja", "fr"]) assert.ok(x.i18n[l].title, `${x.title} ${l}`);
  for (const g of groups) for (const s of G.SIDES) {
    assert.ok((g[s] || []).length <= 6, g.id);
    for (const d of g[s] || []) assert.ok(d.title.replace("+ ", "").split(" ").length <= 3, d.title);
  }
});
test("groups and order are the kit's; every video is reachable, in its group", () => {
  const l = G.layout(demo());
  assert.deepEqual(l.map((g) => g.id), ["soul", "anywhere", "work", "fast", "connect", "others"]);
  assert.equal(G.first(l[0], "web"), at("web-soul"));   // the page opens with our own Linux desktop
  for (const id of ids) assert.ok(G.place(l, at(id)), id);
  assert.deepEqual(G.place(l, at("desktop-quic")), { group: 4, side: "app" });
});
test("a demo not recorded, or not on this site, is there without a video", () => {
  const l = G.layout(demo());
  assert.equal(l[1].app.find((d) => d.title === "Mac").video, -1);
  const less = G.layout({ groups, videos: ids.filter((id) => id !== "mac-host").map(video) });
  assert.equal(less[1].web.find((d) => d.title === "Mac").video, -1);
});
test("a side without a recording: the group opens on the other one; the switch goes to the same demo", () => {
  const l = G.layout(demo());
  assert.equal(G.sideOf(l[5], "app"), "web"); assert.equal(G.sideOf(l[0], "app"), "web"); assert.equal(G.sideOf(l[2], "app"), "app");
  assert.equal(G.across(l[2], "app", at("web-camera")), at("desktop-camera"));
  assert.equal(G.across(l[4], "app", at("web-connect-wt")), at("desktop-quic"));   // no such demo there: its first
});
test("no groups, or none usable: the flat list, as before", () => {
  for (const g of [undefined, null, {}, [], [null, {}], [{ id: "x", title: "X", web: [{ id: "gone", title: "Gone" }] }]]) assert.equal(G.layout(demo({ groups: g })), null);
  assert.equal(G.place(G.layout({ groups, videos: [...ids.map(video), video("new-one")] }), ids.length), null);
});
test("when and with which version, as far as the kit wrote it", () => {
  assert.deepEqual(G.recorded({ recorded: { recorded: "2026-12-18T15:16:14Z", freerdp: "20261218.4" } }), ["2026-12-18", "20261218.4"]);
  assert.deepEqual(G.recorded({ recorded: { host: "20261218.4," } }), []); assert.deepEqual(G.recorded({}), []);
});
test("Next leads through every demo of a side once, group by group, then back to the first", () => {
  const l = G.layout(demo()), start = G.first(l[0], "web"), seen = [start];
  for (let d = G.next(l, start); d.video !== start; d = G.next(l, d.video)) { seen.push(d.video); assert.ok(seen.length <= ids.length); }
  const groupOf = seen.map((v) => G.place(l, v).group);
  assert.deepEqual(groupOf, [...groupOf].sort((a, b) => a - b));
  for (const g of l) for (const d of g.web) if (d.video >= 0) assert.ok(seen.includes(d.video), d.title);
  assert.equal(G.next(G.layout({ groups, videos: [video("web-soul")] }), 0), null);   // one demo: nothing to lead to
});
