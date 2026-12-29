// The cameras of this browser during a session: which there are, which the user switched on, and what the client has
// to be told when one is switched, plugged in or pulled out. No page and no browser calls here (devices-ui.js has
// those), so node tests it.
//
// A camera keeps its place for the whole session: the client knows it by that (Module.freerdpCameras[n], the camera
// channel's "web<n>", freerdp_web_devices_switch in FreeRDP's sdl_web_devices.cpp), so a list that changes never moves
// one onto another's place. A new camera is never switched on by itself; one that was on and comes back is.
(function (root) {
  "use strict";
  const MAX = 8;   // the client's places
  // off: the names of the cameras this host keeps off; on: whether the host shares cameras at all
  function tracker({ on = false, off = [] } = {}) {
    const slots = [];   // { id, name, here, on, told }
    const wanted = (s) => s.here && s.on;
    // before the user allowed the camera a browser gives one entry without a name or an id
    const blank = (devs) => devs.length > 0 && devs.every((d) => !d.deviceId);
    function add(d, isOn) {
      const s = { id: d.deviceId || "", name: d.label || "", here: true, on: isOn, told: false };
      const free = slots.findIndex((o) => !o.here && !o.on && !o.told);
      if (free >= 0) slots[free] = s; else if (slots.length < MAX) slots.push(s); else return -1;
      return slots.indexOf(s);
    }
    // the browser's list now (enumerateDevices()'s video inputs). start: the session's first; chosen: the id of the
    // camera the user just allowed. Returns the place of a camera that was plugged in and never seen, or -1
    function read(devs, { start = false, chosen = "" } = {}) {
      const known = slots.some((s) => s.id);
      if (blank(devs)) {
        // names that were there and are hidden again say nothing about what is plugged in
        if (known) return -1;
        if (slots.length) { slots[0].here = true; return -1; }
        const n = add({}, start && on);
        return start ? -1 : n;
      }
      // the entry without a name turns out to be one of these
      const unnamed = slots.find((s) => !s.id);
      if (unnamed && devs.length) {
        const d = devs.find((x) => x.deviceId === chosen) ?? devs[0];
        Object.assign(unnamed, { id: d.deviceId, name: d.label || "" });
      }
      for (const s of slots) {
        const d = devs.find((x) => x.deviceId === s.id);
        s.here = !!d;
        if (d?.label) s.name = d.label;
      }
      let fresh = -1;
      for (const d of devs) {
        if (slots.some((s) => s.id === d.deviceId)) continue;
        // in another socket it may have another id
        const moved = d.label && slots.find((s) => !s.here && s.name === d.label);
        if (moved) { moved.id = d.deviceId; moved.here = true; continue; }
        const n = add(d, start && on && !off.includes(d.label));
        if (!start && !unnamed && n >= 0) fresh = n;
      }
      return fresh;
    }
    return {
      read,
      get slots() { return slots; },
      switch(n, isOn) { if (slots[n]) slots[n].on = isOn; },
      // what the client was not told yet: [{ place, name, on }]; from here on it was
      changes() {
        const out = [];
        slots.forEach((s, place) => { if (wanted(s) !== s.told) { s.told = wanted(s); out.push({ place, name: s.name, on: s.told }); } });
        return out;
      },
      // for Module.freerdpCameras
      list: () => slots.map((s) => ({ deviceId: s.id, label: s.name })),
      // what the host keeps: any on, and the names of those off
      kept() {
        const camera = slots.some((s) => s.on);
        // one that is off and not plugged in today stays off
        const names = off.filter((o) => !slots.some((s) => s.name === o)).concat(slots.filter((s) => !s.on && s.name).map((s) => s.name));
        return { camera, off: camera ? [...new Set(names)] : [] };
      },
    };
  }
  // the client's two masks (sdl_web_devices_emscripten.js)
  const heard = (live, recording) => ({
    live: { sound: !!(live & 1), mic: !!(live & 2), camera: !!(live & 4) },
    mic: !!(recording & 2),
    cameras: Array.from({ length: MAX }, (_, n) => !!(recording & (1 << (8 + n)))),
  });
  // what the command line of this session starts with
  const started = (args) => ({
    sound: !args.some((a) => /^\/audio-mode:[12]$/i.test(a)) && args.some((a) => /^[/+](?:sound|audio)(?::|$)/i.test(a)),
    mic: args.some((a) => /^[/+](?:microphone|mic)(?::(?!off$|false$)|$)/i.test(a)),
    camera: args.some((a) => /^[/+]dvc:rdpecam(?:,|$)/i.test(a)),
  });
  // why the browser gave no microphone or camera: "refused", "none" there, or "busy" (anything else)
  const why = (e) => /^(?:NotAllowedError|SecurityError)$/.test(e?.name) ? "refused"
    : /^(?:NotFoundError|OverconstrainedError)$/.test(e?.name) ? "none" : "busy";
  const api = { MAX, tracker, heard, started, why };
  root.FreeRDPDevices = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
