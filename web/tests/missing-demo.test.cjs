// node --test web/tests/missing-demo.test.cjs: a demo the kit's list names but that has no recording on this site
"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict");
const G = require("../demo-groups.js"), { groups } = require("./fixtures/demo-groups.json");
const demo = (gone) => ({ groups, videos: groups.flatMap((g) => G.SIDES.flatMap((s) => g[s] || [])).map((d) => d.id).filter((id) => id && !gone.includes(id)).map((id) => ({ id, title: id, src: `demo/${id}.mp4` })) });
const where = (d, id) => G.unrecorded(d, G.layout(d), id);

test("it is known, with its group and side; a recorded one and an unknown one are not", () => {
  const d = demo(["mac-host", "desktop-udp"]);
  assert.deepEqual(where(d, "mac-host"), { group: 0, side: "web" });
  assert.deepEqual(where(d, "desktop-udp"), { group: 3, side: "app" });
  for (const id of ["windows-host", "no-such-demo", "intro", "", undefined]) assert.equal(where(d, id), null, String(id));
});
test("its whole group without a recording, or no groups to show: known all the same; a list without groups knows none", () => {
  const own = groups[2], d = demo(G.SIDES.flatMap((s) => own[s] || []).map((x) => x.id));
  assert.ok(!G.layout(d).some((g) => g.id === own.id)); assert.deepEqual(where(d, own.web[0].id), { group: 0, side: "web" });
  const flat = { ...d, groups: [null, {}, { id: "x", title: "X", web: [null, { id: "mac-host", title: "Mac" }] }] };
  flat.videos = flat.videos.filter((v) => v.id !== "mac-host"); assert.equal(G.layout(flat), null); assert.deepEqual(where(flat, "mac-host"), { group: 0, side: "web" });
  assert.equal(where({ videos: d.videos }, own.web[0].id), null);
});
