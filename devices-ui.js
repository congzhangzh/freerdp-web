// Devices on the session's toolbar: sound, the microphone and each camera, switched while the session runs, without
// connecting again; a camera plugged in meanwhile is offered in a bar, never taken by itself. The client side is
// FreeRDP's sdl_web_devices.cpp; which camera is which, devices.js. Uses app.js's $, t, log, Module and info.
// Off is off at once: the page stops the tracks itself, so the browser's recording sign goes out even while the
// client is busy; the client then closes the device and, for a camera, tells the server that it is gone.
// The browser asks the user, on the press of a switch; a "no" is one line here, not asked again until the next press.
(function () {
  "use strict";
  const D = FreeRDPDevices, SOUND = 0, MIC = 1, CAMERA = 2, OFFER_MS = 8000;
  // the session's: null without one
  let s = null, note = "", barTimer = 0, looking = 0;
  // the session's own client: each connection has a new one, and app.js may have made the next already
  const client = () => s?.client;
  const canSwitch = () => typeof client()?._freerdp_web_devices_switch === "function";
  const media = () => navigator.mediaDevices;
  const devices = async (kind) => (await media().enumerateDevices()).filter((d) => d.kind === kind);

  function tell(kind, on, place = 0, name = "") {
    if (!canSwitch()) return;
    if (client().ccall("freerdp_web_devices_switch", "number", ["number", "number", "string", "number"], [kind, place, name, on ? 1 : 0]) !== 1)
      log("[page] devices: the client did not take the switch");
  }
  const stopTracks = (one) => one?.stream?.getTracks().forEach((track) => track.stop());
  const captures = () => Object.values(client()?.freerdpAudin ?? {});
  function tellMic() {
    const on = s.mic && s.micHere;
    if (!on) captures().forEach(stopTracks);
    tell(MIC, on);
  }
  function tellCameras() {
    client().freerdpCameras = s.cameras.list();   // the client looks a camera up there when it opens it
    for (const c of s.cameras.changes()) {
      if (!c.on) stopTracks(client().freerdpCamera?.[c.place]);
      tell(CAMERA, c.on, c.place, c.name || t("set.camera", "Camera"));
      log(`[page] devices: camera "${c.name || "(no name)"}" ${c.on ? "on" : "off"}`);
    }
  }

  // the permission, on a press: the browser asks once; its stream is closed at once, the client opens its own when
  // the remote computer records. Returns the allowed camera's id ("" for the microphone), or null with note set
  async function allowed(kind, id = "") {
    const video = kind === CAMERA;
    try {
      const has = await navigator.permissions.query({ name: video ? "camera" : "microphone" });
      if (has.state === "granted" && (!video || id)) return id;
    } catch (e) { /* a browser that doesn't say: ask */ }
    try {
      const want = id ? { deviceId: { exact: id } } : true;
      const stream = await media().getUserMedia(video ? { video: want, audio: false } : { audio: true });
      const got = stream.getTracks()[0]?.getSettings?.().deviceId ?? "";
      stream.getTracks().forEach((track) => track.stop());
      return got;
    } catch (e) {
      log(`[page] devices: no ${video ? "camera" : "microphone"}: ${e?.name || e}`);
      note = whyText(kind, e);
      return null;
    }
  }
  function whyText(kind, e) {
    const why = D.why(e);
    if (kind === CAMERA) return why === "refused" ? t("set.cameraDenied", "The browser refused the camera; it stays off")
      : why === "none" ? t("dev.noCamera", "No camera found.") : t("dev.cameraBusy", "The camera can't be opened.");
    return why === "refused" ? t("dev.micDenied", "The browser refused the microphone; it stays off")
      : why === "none" ? t("dev.noMic", "No microphone found.") : t("dev.micBusy", "The microphone can't be opened.");
  }

  // the choice is this host's, for the next connection too
  function keep(patch) {
    const h = HostsUI.host(s.host);
    if (!h) return;
    const session = FreeRDPOptions.normalize({ ...h.session, ...patch });
    HostsUI.update({ session }, s.host);
    if (HostsUI.selected === s.host) showSession(session);
  }
  const namesOff = (host) => FreeRDPOptions.normalize(HostsUI.host(host)?.session).camerasOff.split("\n").filter(Boolean);
  const keepCameras = () => { const k = s.cameras.kept(); keep({ camera: k.camera, camerasOff: k.off.join("\n") }); };

  function switchSound() {
    s.sound = !s.sound; note = "";
    log(`[page] devices: sound ${s.sound ? "on" : "off"}`);
    tell(SOUND, s.sound); keep({ audio: s.sound }); render();
  }
  async function switchMic() {
    const now = s, on = !now.mic;
    note = "";
    if (on) {
      if (await allowed(MIC) === null || now !== s || now.mic) { render(); return; }
      now.micHere = true;
    }
    now.mic = on;
    log(`[page] devices: microphone ${on ? "on" : "off"}`);
    tellMic(); keep({ mic: on }); render();
  }
  async function switchCamera(place) {
    const now = s, camera = now.cameras.slots[place], on = !camera?.on;
    note = "";
    if (!camera) return;
    if (on) {
      const id = await allowed(CAMERA, camera.id);
      if (id === null || now !== s || camera.on) { render(); return; }
      now.cameras.read(await devices("videoinput"), { chosen: id });   // its name is known only now
      if (now !== s) return;
    }
    now.cameras.switch(place, on);
    tellCameras(); keepCameras(); render();
  }

  // ---- the menu
  function row(kind, place, text, on, used, live) {
    const b = document.createElement("button");
    b.setAttribute("role", "menuitemcheckbox"); b.setAttribute("aria-checked", String(on));
    b.dataset.dev = `${kind}.${place}`;
    b.textContent = `${on ? "☑" : "☐"} ${text}`;
    if (used) { const u = document.createElement("small"); u.className = kind === MIC ? "used mic" : "used cam"; u.textContent = t("dev.inUse", "in use"); b.append(u); }
    if (!live) { const w = document.createElement("small"); w.textContent = t("dev.next", "From the next connection"); b.append(w); }
    b.onclick = () => (kind === SOUND ? switchSound() : kind === MIC ? switchMic() : switchCamera(place));
    return b;
  }
  const grey = (text) => { const w = document.createElement("small"); w.className = "why"; w.textContent = text; return w; };
  function render() {
    showUse();
    const m = $("devicesMenu");
    if (!s || m.hidden) { if (s && note) say(note); return; }
    const live = (k) => canSwitch() && s.live[k], items = [row(SOUND, 0, t("set.sound", "Sound"), s.sound, false, live("sound"))];
    if (!media()) items.push(grey(t("dev.insecure", "The microphone and the camera need a secure page (https or localhost).")));
    else {
      items.push(row(MIC, 0, t("set.mic", "Microphone"), s.mic, s.micUsed, live("mic")));
      if (s.mic && !s.micHere) items.push(grey(t("dev.noMic", "No microphone found.")));
      const here = s.cameras.slots.map((c, n) => ({ c, n })).filter(({ c }) => c.here || c.on);
      if (cameraH264 === false) items.push(grey(t("set.cameraNoH264", "This browser can't encode the camera picture (it needs H.264 video encoding); try Chrome, Edge or Safari")));
      else if (!here.length) items.push(grey(t("dev.noCamera", "No camera found.")));
      else for (const { c, n } of here) {
        items.push(row(CAMERA, n, c.name || t("set.camera", "Camera"), c.on, s.used[n], live("camera")));
        if (!c.here) items.at(-1).append(grey(t("dev.pulledOut", "pulled out; it comes back when you plug it in")));
      }
    }
    // USB: libusb's WebUSB side lists the devices once, when the connection starts
    if (usbHere) items.push(grey(!navigator.usb ? t("set.usbNoWebUsb", "USB sharing needs Chrome or Edge.")
      : !usbReady ? t("dev.usbNone", "USB devices can't be shared with this build of the client.")
      : t("dev.usb", "USB devices: choose them in the session settings, before you connect.")));
    if (note) { const w = grey(note); w.setAttribute("role", "status"); items.push(w); }
    const focused = document.activeElement?.dataset?.dev;
    m.replaceChildren(...items);
    if (focused) m.querySelector(`[data-dev="${focused}"]`)?.focus();
  }
  function showMenu(show = $("devicesMenu").hidden) {
    const m = $("devicesMenu");
    m.hidden = !show;
    if (!show) { note = ""; return; }
    note = ""; render();
    const r = $("tbDevices").getBoundingClientRect();
    m.style.top = r.bottom + 4 + "px"; m.style.left = "8px";   // its full width, before it is placed
    m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + "px";
    m.querySelector("button")?.focus();
  }
  // the dots: red for the microphone, green for a camera, also while the toolbar is hidden
  function showUse() {
    const mic = !!s?.micUsed, cam = !!s?.used.some(Boolean);
    document.body.classList.toggle("dev-mic", mic); document.body.classList.toggle("dev-cam", cam);
    const text = [mic && t("dev.micInUse", "Microphone in use"), cam && t("dev.cameraInUse", "Camera in use")].filter(Boolean).join(" · ");
    $("devMark").textContent = text;
    $("tbDevices").title = text || t("tb.devicesTitle", "Sound, microphone and cameras in this session; a change applies at once");
  }

  // ---- the bar: a camera that was plugged in, or one line while the menu is closed
  function hideBar() { clearTimeout(barTimer); $("devBar").hidden = true; $("devBar").dataset.place = ""; }
  function say(text, place = -1) {
    clearTimeout(barTimer);
    $("devText").textContent = text; $("devAnswers").hidden = place < 0;
    $("devBar").dataset.place = place < 0 ? "" : place;
    $("devBar").hidden = false;
    barTimer = setTimeout(hideBar, OFFER_MS);
    if (place < 0) note = "";
  }
  function offer(place) {
    const device = s.cameras.slots[place].name || t("set.camera", "Camera");
    log(`[page] devices: "${device}" is plugged in`);
    showMenu(false);   // it would cover the question
    say(t("dev.pluggedIn", `${device} is plugged in. Use it on the remote desktop?`, { device }), place);
  }

  // something was plugged in or pulled out; one device gives several events
  async function look() {
    const now = s;
    if (!now || !media()) return;
    let all;
    try { all = await media().enumerateDevices(); } catch (e) { return; }
    if (now !== s) return;
    const fresh = now.cameras.read(all.filter((d) => d.kind === "videoinput"));
    tellCameras();
    if (fresh >= 0 && cameraH264 !== false && canSwitch() && now.live.camera) offer(fresh);
    const asked = $("devBar").dataset.place;
    if (asked && !now.cameras.slots[asked]?.here) hideBar();
    const micHere = all.some((d) => d.kind === "audioinput");
    if (micHere !== now.micHere) { now.micHere = micHere; tellMic(); }
    // the microphone in use was pulled out, another one is there: the client opens the browser's choice anew
    else if (now.mic && micHere && captures().some(ended)) again(now, MIC, 0, () => now.micUsed, () => now.mic && now.micHere);
    // a camera pulled out and in again before this look: as good as new to the list, its track is over
    now.cameras.slots.forEach((c, n) => {
      if (c.told && ended(client().freerdpCamera?.[n])) again(now, CAMERA, n, () => now.used[n], () => c.told, c.name);
    });
    render();
  }
  const ended = (one) => !!one?.stream?.getTracks().some((track) => track.readyState === "ended");
  // off, and on once the client has closed it, if it is still wanted then
  async function again(now, kind, place, used, wanted, name = "") {
    tell(kind, false, place, name);
    for (let i = 0; i < 20 && used(); i++) await new Promise((r) => setTimeout(r, 100));
    if (now === s && wanted()) tell(kind, true, place, name);
  }

  // ---- for the page (app.js)
  window.DevicesUI = {
    // Module.onFreerdpDevices: what the server takes, and what is open
    heard(live, recording) {
      if (!s) return;
      const h = D.heard(live, recording);
      Object.assign(s, { live: h.live, micUsed: h.mic, used: h.cameras });
      render();
    },
    // right before the client starts. devs, refused: app.js cameraList
    start(args, host, { devs, refused }) {
      this.stop();
      const on = D.started(args);
      s = { client: Module, host, sound: on.sound, mic: on.mic, micHere: true, micUsed: false, used: [], live: {},
        cameras: D.tracker({ on: on.camera && !refused && cameraH264 !== false, off: namesOff(host) }) };
      s.cameras.read(devs, { start: true });
      if (canSwitch()) tellCameras();
      else s.client.freerdpCameras = s.cameras.list().filter((c, n) => s.cameras.slots[n].on);   // an older client offers them all, once
      $("tbDevices").hidden = false;
      if (on.camera && refused) note = whyText(CAMERA, refused);
      render();
    },
    // the session is over, or its client is: nothing of it goes on recording
    stop() {
      if (!s) return;
      captures().forEach(stopTracks); Object.values(client().freerdpCamera ?? {}).forEach(stopTracks);
      s = null; note = "";
      hideBar(); $("devicesMenu").hidden = true; $("tbDevices").hidden = true; showUse();
    },
    micFailed(e) {
      log("[page] microphone: " + (e?.name ? e.name + ": " + e.message : e));
      if (!s) return;
      s.mic = false; note = whyText(MIC, e); tellMic(); render();   // the host's own choice stays
    },
    cameraFailed(e, place) {
      if (!s?.cameras.slots[place]) return;
      s.cameras.switch(place, false); note = whyText(CAMERA, e); tellCameras(); render();
    },
    relabel() { if (s) render(); else showUse(); },
  };
  $("tbDevices").onclick = () => showMenu();
  $("devUse").onclick = () => { const n = $("devBar").dataset.place; hideBar(); if (s && n !== "" && !s.cameras.slots[n]?.on) switchCamera(+n); backToCanvas(); };
  // for a host that shares cameras: not this one, next time either
  $("devLater").onclick = () => {
    const name = s?.cameras.slots[$("devBar").dataset.place || -1]?.name;
    hideBar();
    if (name) keep({ camerasOff: [...new Set([...namesOff(s.host), name])].join("\n") });
    backToCanvas();
  };
  document.addEventListener("pointerdown", (e) => { if (!$("devicesMenu").hidden && !e.target.closest("#devicesMenu, #tbDevices")) showMenu(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("devicesMenu").hidden) { showMenu(false); backToCanvas(); } });
  media()?.addEventListener?.("devicechange", () => { clearTimeout(looking); looking = setTimeout(look, 300); });
  globalThis.FreeRDPi18n?.onChange(() => window.DevicesUI.relabel());
  showUse();
})();
