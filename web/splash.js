// The splash: on a first visit, the demo videos (a minute or so each) before the client, with
// Skip; the header's "Demo" shows it again. Only where the site has them: the release kit,
// publishing the site, puts the videos and demo/demo.json next to the page (site.sh does the
// same locally, with fetch-media.sh); without them nothing shows.
//
// The demos stand in the kit's groups (demo.json's "groups", demo-groups.js): a row of groups, the
// switch Web page | Desktop app, and the open group's demos only. Without groups, one flat list.
//
// Each demo has an address to share, shown under it with Copy link: index.html#<id>, its "id"
// in demo.json (the kit's build/site-anchors.json, stamped in when the site is made, keeps it
// for good), or
// else its file name without the extension. Its file name and "aliases" (earlier addresses)
// lead to it too, and so does any other anchor: #intro, or one no demo has any more, opens the
// first. While the splash is open the address bar follows the tab; closing it drops the
// anchor, so a reload gives the client.
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const t = (key, text) => globalThis.FreeRDPi18n?.t(key, text) ?? text;   // i18n.js
  // a demo's title or caption in the page's language, as the kit wrote it in demo.json (i18n.js)
  const kitWords = (v, field) => globalThis.FreeRDPi18n?.kit(v, field) ?? v[field];
  const KEY = "freerdp-web-splash", SOUND_KEY = "freerdp-web-splash-sound";
  const G = globalThis.FreeRDPDemoGroups;
  // groups: demo-groups.js's layout, or null (a flat list); side: the visitor's choice, kept from group to group
  let videos = [], current = 0, opener = null, groups = null, group = 0, side = "web";
  // the demos' sound is part of the show: on, unless the viewer turned it off once
  let wantSound = true;
  try { wantSound = localStorage.getItem(SOUND_KEY) !== "off"; } catch (e) {}
  let expectMuted = null;   // what this script last set, to tell the viewer's own changes apart
  const { fileId, idOf } = G;
  const names = (v) => [idOf(v), fileId(v), ...(Array.isArray(v.aliases) ? v.aliases : [])];
  // the first demo to show: the first group's first, or the list's
  const firstDemo = () => Math.max(0, groups ? G.first(groups[0], G.sideOf(groups[0], "web")) : 0);
  // the demo an anchor asks for; -1 without one
  const indexOf = (hash) => {
    let id = hash.replace(/^#/, "");
    try { id = decodeURIComponent(id); } catch (e) {}
    if (!id) return -1;
    const i = videos.findIndex((v) => names(v).includes(id));
    return i < 0 ? firstDemo() : i;
  };
  const setHash = (hash) => history.replaceState(history.state, "", location.pathname + location.search + hash);
  function setMuted(muted) {
    const video = $("splashVideo");
    expectMuted = muted; video.muted = muted;
    // the browser kept the sound off (no click yet on this site): the button turns it on
    $("splashSound").hidden = !(muted && wantSound);
  }
  function play() {
    const video = $("splashVideo");
    setMuted(!wantSound);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    video.play().catch((e) => {
      // browsers start a video with sound only after a click on the site; until then, muted
      if (e.name !== "NotAllowedError" || video.muted) return;
      setMuted(true);
      video.play().catch(() => {});
    });
  }
  function choose(i) {
    current = i;
    const v = videos[i], video = $("splashVideo");
    const at = groups && G.place(groups, i);
    if (at) { group = at.group; side = at.side === G.sideOf(groups[group], side) ? side : at.side; }
    draw();
    video.poster = v.poster; video.src = v.src;
    describe(v);
    setHash("#" + idOf(v));
    // the demo's address in full, also where there is no address bar (the installed app)
    $("splashLink").href = location.href;
    $("splashLink").textContent = location.host + location.pathname + location.hash;
    $("splashCopy").textContent = t("hosts.link", "Copy link");
    play();
  }
  // under the video: what it shows and with what (the kit's title), when, with which version; then the caption
  function describe(v) {
    $("splashFacts").textContent = [kitWords(v, "title"), ...G.recorded(v)].join(" · ");
    $("splashCaption").textContent = kitWords(v, "caption");
  }
  // a link, so a demo's address can be copied or opened in a new tab; a plain click stays here.
  // Without a video: grey, "not recorded yet"
  function tab(text, i, selected) {
    const a = document.createElement("a");
    a.className = "button"; a.setAttribute("role", "tab"); a.setAttribute("aria-selected", String(selected)); a.textContent = text;
    if (i < 0) {
      a.setAttribute("aria-disabled", "true"); a.title = t("splash.notYet", "not recorded yet");
      a.setAttribute("aria-label", `${text}: ${a.title}`);
      return a;
    }
    a.href = "#" + idOf(videos[i]);
    a.onclick = (e) => {
      if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault(); choose(i);
    };
    return a;
  }
  function draw() {
    const g = groups?.[group], shown = g && G.sideOf(g, side), focus = document.activeElement?.closest?.("#splashTabs, #splashGroups, #splashSides");
    $("splashGroups").hidden = $("splashSides").hidden = !g;
    if (g) {
      $("splashGroups").replaceChildren(...groups.map((x, j) => tab(kitWords(x, "title"), G.first(x, G.sideOf(x, side)), j === group)));
      $("splashSides").replaceChildren(...G.SIDES.map((s) =>
        tab(s === "web" ? t("splash.web", "Web page") : t("splash.app", "Desktop app"), G.across(g, s, current), s === shown)));
    }
    $("splashTabs").replaceChildren(...(g ? g[shown].map((d) => tab(kitWords(d, "title"), d.video, d.video === current))
      : videos.map((v, i) => tab(kitWords(v, "title"), i, i === current))));
    // on a phone a row is wider than the window and scrolls: what is open stays in sight (a link opens any group)
    for (const id of ["splashGroups", "splashTabs"]) {
      const row = $(id), on = row.querySelector("[aria-selected=true]");
      if (!on || row.scrollWidth <= row.clientWidth) continue;
      const r = row.getBoundingClientRect(), o = on.getBoundingClientRect();
      row.scrollLeft += o.left - r.left - (r.width - o.width) / 2;
    }
    // the row was drawn anew under the visitor's finger: keep the keyboard where it was
    if (focus) focus.querySelector("[aria-selected=true]")?.focus();
  }
  function open(i = current) {
    if ($("splash").hidden) opener = document.activeElement;
    $("splash").hidden = false;
    choose(i);
    $("splashSkip").focus();
  }
  function close() {
    const video = $("splashVideo");
    video.pause(); video.removeAttribute("src"); video.load();   // stop downloading
    $("splash").hidden = true;
    setHash("");
    try { localStorage.setItem(KEY, "seen"); } catch (e) {}
    (opener && opener.focus ? opener : $("user")).focus();
  }
  function soundOn() {
    wantSound = true;
    setMuted(false);
    $("splashVideo").play().catch(() => {});
  }
  $("splashSkip").onclick = close;
  $("splashStart").onclick = close;
  $("splashSound").onclick = soundOn;
  $("splashCopy").onclick = () => {
    const done = (text) => { $("splashCopy").textContent = text; };
    navigator.clipboard.writeText($("splashLink").href).then(() => done(t("copied", "Copied")), () => done(t("splash.select", "Copy: select the link")));
  };
  // the link itself opens this demo here, not a second page
  $("splashLink").onclick = (e) => { if (!(e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) e.preventDefault(); };
  // the first click or key in the splash is the gesture the browser waited for (not one on the
  // video: its own speaker button would turn the sound straight off again)
  for (const type of ["pointerdown", "keydown"]) {
    $("splash").addEventListener(type, (e) => {
      if (e.target !== $("splashVideo") && wantSound && $("splashVideo").muted && !$("splash").hidden) soundOn();
    });
  }
  // the video's own speaker button: the viewer's choice, kept for the next visit
  $("splashVideo").addEventListener("volumechange", () => {
    const muted = $("splashVideo").muted;
    if (muted === expectMuted) return;
    expectMuted = muted; wantSound = !muted;
    $("splashSound").hidden = true;
    try { localStorage.setItem(SOUND_KEY, muted ? "off" : "on"); } catch (e) {}
  });
  $("splash").addEventListener("click", (e) => { if (e.target === $("splash")) close(); });
  $("splash").addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); close(); } });
  $("demoOpen").onclick = () => open();
  // connecting closes it (the remote desktop takes the window), and it doesn't open by itself after that:
  // on a slow line Connect can come before the list of demos
  let connected = false;
  $("connectForm").addEventListener("submit", () => { connected = true; if (!$("splash").hidden) close(); });
  // a demo's address typed or followed while the page is open
  addEventListener("hashchange", () => { const i = indexOf(location.hash); if (videos.length && i >= 0) open(i); });
  fetch("demo/demo.json").then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (!d || !Array.isArray(d.videos) || !d.videos.length) return;
    videos = d.videos; groups = G.layout(d); current = firstDemo();
    $("demoOpen").hidden = false;
    if (connected) return;
    let seen = false;
    try { seen = localStorage.getItem(KEY) === "seen"; } catch (e) {}
    // index.html#intro (the help pages' ▶ Intro) or a demo's address opens it as well
    const asked = indexOf(location.hash);
    if (asked >= 0) open(asked);
    else if (!seen && !new URLSearchParams(location.search).has("autoconnect")) open();
  }).catch(() => {});
  // a new language: the tabs and the caption in it
  globalThis.FreeRDPi18n?.onChange(() => {
    if (videos[current] && !$("splash").hidden) { draw(); describe(videos[current]); }
  });
})();
