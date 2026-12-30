// The splash's demos in the kit's groups (splash.js shows them). demo.json, from the release kit:
//   "groups": [{ id, title, i18n, "web": [{ id, title, i18n }], "app": [...] }]
// in the order to show; "web" and "app" are the two sides of the switch (the demo shows this page,
// or the desktop app). An entry without an id, or whose video is not on this site, is not recorded
// yet. The kit's list decides group and order; nothing is ordered here.
(function (root) {
  "use strict";
  const SIDES = ["web", "app"];
  const fileId = (v) => v.src.replace(/^.*\//, "").replace(/\.[^.]*$/, "");
  const idOf = (v) => v.id || fileId(v);
  // [{ id, title, i18n, web: [{ title, i18n, video }], app: [...] }], video: a place in `videos`, -1 = not
  // recorded yet; null without usable groups: the page shows the flat list
  function layout(demo) {
    const videos = demo.videos, byId = new Map(videos.map((v, i) => [idOf(v), i]));
    if (!Array.isArray(demo.groups)) return null;
    const groups = demo.groups.filter((g) => g && typeof g.title === "string").map((g) => ({ id: g.id, title: g.title, i18n: g.i18n,
      ...Object.fromEntries(SIDES.map((s) => [s, (Array.isArray(g[s]) ? g[s] : []).filter((d) => d && typeof d.title === "string")
        .map((d) => ({ title: d.title, i18n: d.i18n, video: d.id !== undefined && byId.has(d.id) ? byId.get(d.id) : -1 }))])) }));
    const shown = groups.filter((g) => SIDES.some((s) => g[s].some((d) => d.video >= 0)));
    return shown.length ? shown : null;
  }
  // a demo the kit's list names, without a recording on this site: where it stands, { group, side } (group 0 when its
  // own group isn't shown); null for a demo that is here, and for an id the list doesn't name
  function unrecorded(demo, groups, id) {
    if (!id || demo.videos.some((v) => idOf(v) === id) || !Array.isArray(demo.groups)) return null;
    for (const g of demo.groups) for (const side of SIDES)
      if (Array.isArray(g?.[side]) && g[side].some((d) => d?.id === id)) return { group: Math.max(0, (groups || []).findIndex((x) => x.id === g.id)), side };
    return null;
  }
  // the first recorded demo of a side; -1 without one
  const first = (group, side) => group[side].find((d) => d.video >= 0)?.video ?? -1;
  // where a video stands: { group, side }; null for one in no group (its address still opens it)
  function place(groups, video) {
    for (let g = 0; g < groups.length; g++) for (const side of SIDES) if (groups[g][side].some((d) => d.video === video)) return { group: g, side };
    return null;
  }
  // the side a group opens on: the one chosen, or the other where that one has no recording
  const sideOf = (group, wanted) => first(group, wanted) >= 0 ? wanted : SIDES.find((s) => first(group, s) >= 0);
  // the same demo on the other side (the same title), else that side's first
  const across = (group, side, video) => {
    const from = SIDES.flatMap((s) => group[s]).find((d) => d.video === video);
    return group[side].find((d) => d.video >= 0 && d.title === from?.title)?.video ?? first(group, side);
  };
  // the demo after this one: along its row, then the next group's row on the same side (a group with nothing there: its
  // other side), and from the last back to the first. { title, i18n, video }; null when there is no other
  function next(groups, video) {
    const at = place(groups, video);
    if (!at) return null;
    const rows = groups.map((g, i) => g[i === at.group ? at.side : sideOf(g, at.side)].filter((d) => d.video >= 0));
    const all = [...rows.slice(at.group), ...rows.slice(0, at.group)].flat();
    const d = all[(all.findIndex((x) => x.video === video) + 1) % all.length];
    return d.video === video ? null : d;
  }
  // when and with which version, as far as the kit wrote it: ["2026-12-18", "20261218.4"]
  const recorded = (v) => {
    const r = v.recorded || {}, date = String(r.date || r.recorded || "").match(/^\d{4}-\d\d-\d\d/), version = String(r.version || r.freerdp || "").match(/^\d{8}\.\d+/);
    return [date?.[0], version?.[0]].filter(Boolean);
  };
  const api = { SIDES, fileId, idOf, layout, unrecorded, first, place, sideOf, across, next, recorded };
  root.FreeRDPDemoGroups = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
