# Web UI design

Decided on 2026-10-18 and implemented in the same change. [Hosting](hosting.md) covers how
the page is published.

## Purpose

The page is part of a complete remote desktop path for the xrdp community: native and
browser clients, xrdp packages for current Linux distributions
([rdp-release-kit](https://github.com/congzhangzh/rdp-release-kit)), and plain guidance for
connecting safely. A server alone does not help someone who cannot connect to it, so the
client comes first: reliable, understandable when it fails, and ready to use without
reading anything. Expert controls exist, but out of the way.

## Default experience: three fields and Connect

| Element | Decision |
|---|---|
| Form | Gateway, User, Password, **Connect**. A real `<form>` with `autocomplete="username"` / `"current-password"`, so the browser's password manager offers to save and fill the password. The page itself never stores a password. |
| Safety notice | Always at the top: the route the selected host takes. For FreeRDP's server, installed with `--enable-quic`: *this browser → WebTransport → server:3388*. For a host with a gateway, a choice of what stands behind it: FreeRDP's server (chosen at the start), *this browser → gateway 127.0.0.1:3390 → SSH → 127.0.0.1:3388* with its two lines, the tunnel and websockify, or xrdp, *… → SSH → RDP 127.0.0.1:3389* with its one SSH line; each line has a Copy button. The commands follow the gateway port; `user@server` stays fixed text, never the user name typed in the form, because this notice is on screen in a screen share or a recording. |
| Before the session | No black canvas: only the form. The canvas appears when the session starts. |
| Help | Five pages, linked from the top of every page: **Safety and tunnels** (`safety.html`), **Manual** (`manual.html`: one booklet for each language, in `web/manual/`, the page's language first), **Keyboard** (`keyboard.html`), **Get a server** (`server.html`), **Get a client** (`client.html`). **Install as app** (`install.html`) is linked from Get a client and from Direct TCP, not from the header: most visitors don't need it (since 20261030.2). Help is reachable by click and keyboard, never only through a tooltip. |
| Look | One left-aligned column, system font, light and dark from the system setting. No web fonts: an Isolated Web App cannot load them. |

## Hosts

Decided on 2026-10-18 (0.3.0). A bar under the safety notice lists the saved hosts, each with
its name and gateway, never its user (a screen share shows this bar; since 20261104.3); the form
and both panels below show and edit the **selected** host, and every edit is saved into it
as it is typed. **New host** starts from the defaults, **Duplicate** from the selected one
(without its saved password), **Delete** asks for a second click. A first visit has one host,
"My server", so the simple case still reads as three fields and Connect; settings from 0.2
become that host.

A host is a name, an address (a gateway, or with Direct TCP the RDP server: both kept), a
user, its session settings, its advanced options and full screen. **Never a password**:

- By default the browser's password manager keeps it (the form has `username` /
  `current-password` fields). It keys passwords by user name, so hosts with the same user
  share one.
- **Keep this host's password in the passkey vault** (Advanced) keeps it encrypted instead,
  per host, unlocked when Connect needs it with any of the vault's passkeys, or with its
  recovery code ([VAULT.md](../web/VAULT.md)). Hosts of the old vault list become hosts of
  the bar.

**Export…** writes all hosts to a file, with the vault's passwords only when that box is
ticked, encrypted with a passphrase when that box is ticked (PBKDF2-SHA-256, AES-256-GCM).
**Import…** adds a file's hosts under free names. The browser's own passwords cannot be
exported by a page; the dialog says so. The keyboard profile stays a preference of the
browser, not of a host.

**Copy link** (20261022.2) copies the selected host's link, `index.html?v=<host:port>`: the
address only, never the user, settings or a password. Opening it selects the saved host with
that address, or adds a new host named after it, with a reminder to check the address before
connecting (anyone can send such a link, and the session's certificate is not checked); the
address then leaves the address bar, so a reload keeps the host chosen afterwards.

## Session settings

A collapsed panel under the form; its summary line says `recommended`, or what differs.

| Setting | Choices (default first) | FreeRDP options (`web/options.js`) |
|---|---|---|
| Sound | on, off | `/sound`; off: `/audio-mode:2` (the server plays nothing) |
| Microphone | off, on; disabled with “not in this build” when the client lacks it | `/microphone`; off: none, so the browser never asks. A client built with FreeRDP's Web Audio backend (`channels/audin/client/emscripten`, #13811; the kit's preview 20261020.1) exports `audin_emscripten_release`, which turns the switch on. The browser asks when the server opens the channel: an xrdp session needs `pipewire-module-xrdp` for that |
| Clipboard | on, off | `+clipboard`; off: `-clipboard`, and the page's clipboard bridge stops too |
| Full screen | off, on | page full screen on Connect (as before) |
| Video | Automatic, Least data, Least CPU, Custom | `/gfx` (FreeRDP's defaults); the others a `/gfx:…` naming every codec of their list, in its order (see below) |
| Priority | Recommended, Save bandwidth, Reduce server load | none; `/network:broadband-low +compression /compression-level:2`; `/network:lan -compression` |
| Shortcuts | FreeRDP, mstsc | see below |

**Priority** is one high-level choice, like a phone's battery mode, not a set of knobs.
*Save bandwidth* means the least data on the wire: the server is told the link is slow
(so it drops wallpaper, themes and animations) and offered the strongest bulk
compression, which costs it CPU. *Reduce server load* means the server works less: a LAN
link and no bulk compression, so it sends more data. The two are mutually exclusive, and
the codec is a separate choice.

**Extra options win.** An option typed into Extra options replaces the generated option
of the same kind (video, sound, clipboard, network, compression); the panel then says
which settings are overridden, and the Advanced section shows the exact options the
client receives. *Restore recommended settings* resets the panel.

**Video** is a list of codecs in an order: AV2, AV1, H.264 (each 4:4:4 or 4:2:0),
RemoteFX progressive, RemoteFX; Planar, ClearCodec and uncompressed bitmaps are always
there. *Least data* puts them in the server's own order, all on, 4:4:4; *Least CPU* puts
first what the browser decodes in hardware, one 4:2:0 stream, and leaves AV2 out; *Custom* is
the visitor's order (drag and drop, or a row's arrows), and editing a preset's list turns it
into Custom. RDP has no way to send an order: the client advertises capability sets and
the server confirms the best one it knows. So the page keeps the order by leaving out every
codec the server would take before one placed above it, and the row says which one.

Settings from earlier versions are migrated: Extra options that held only the old default
`/gfx:AV1:i444` became the Video setting *AV1 4:4:4* with empty Extra options, and since
20261030.6 *AV1 4:4:4* and *AV1 4:2:0* become a Custom list that sends the same `/gfx`.

## Advanced

A collapsed panel. A line under Connect lists any advanced choice in effect, so closing
the panel never hides how the session will connect.

- **Direct TCP** (Isolated Web App only): elsewhere it is disabled, with the reason and a
  link to the install page. In the installed app it starts ticked, because Direct TCP is
  why one installs it; the field then reads *RDP server* and remembers its own address
  list, apart from the gateway's.
- **Passkey vault**: off by default; the browser's password manager is the normal way.
  On, it shows the vault controls and, unlocked, the vault's keys: **Add a passkey**,
  **Create a recovery code**, **Remove** ([VAULT.md](../web/VAULT.md)). The default is *on* for a browser that already has a vault, so nobody loses
  sight of saved hosts. Turning it off locks the vault, clears the password and returns
  the form to the manual connection's remembered settings; encrypted hosts stay stored.
- **Extra options**: free-form FreeRDP options, with the resolved preview. Credential and
  secret-export options are still refused (`validateOptions`).

## Keyboard profiles

FreeRDP's own hotkeys (full screen, disconnect, keyboard grab) are a modifier set plus one key.
FreeRDP's SDL client reads them from `sdl-freerdp.json` (`SDL_KeyModMask`, `SDL_Fullscreen`,
`SDL_Disconnect`, `SDL_Grab`; `client/SDL/SDL3/sdl_input.cpp`), at
`$XDG_CONFIG_HOME/freerdp/`. The page sets `XDG_CONFIG_HOME=/config` in `preRun` (the C runtime
copies `ENV` into `environ` before `main()`) and writes the file into the runtime's in-memory
file system just before `callMain`, from the Keyboard page's choice (`keyboard.js`, saved per
browser). The page logs the file as `[page] hotkeys: …`, and FreeRDP logs the set it uses when
a hotkey fires (`<KMOD_RSHIFT>+<KMOD_RALT>+<SDL_SCANCODE_D> pressed, disconnecting RDP session`).

| Modifiers | |
|---|---|
| **Right Alt + Right Shift** (default) | typing never holds both; Right Alt is Right Option on a Mac |
| Right Ctrl + Right Shift | not on MacBooks, which have no Right Ctrl |
| Right Shift | FreeRDP's own default: a capital D typed with the right hand disconnects |
| Off | `KMOD_NONE`: no hotkeys; full screen and Disconnect stay on the toolbar |

Each action takes a letter, a digit, F1–F12 or a named key (Enter, Space, End, …), never one
another action has. FreeRDP falls back to its default for an unknown key name, so the page
only writes names from its own list. The chosen keys are shown where people look for them:
under **Shortcuts** in the form, on the toolbar's Full screen and Disconnect buttons, and once
in the session after they change. `test-hotkeys.mjs` checks them against the CI xrdp session.

FreeRDP reads the modifiers with `SDL_GetModState()` when its loop handles the key, not from
the key event, so a modifier released very quickly after the key (a script, not a hand) can
miss the hotkey.

The **mstsc** profile adds Windows Remote Desktop's shortcuts on top:

| Keys | Action |
|---|---|
| Ctrl + Alt + Break (or Pause) | full screen on or off |
| Ctrl + Alt + Home | show the connection bar (toolbar) |
| Ctrl + Alt + End | sends Ctrl + Alt + Delete to the remote desktop |

The page takes these keys only while the remote desktop has focus, and the remote side
does not see them. Ctrl + Alt + Delete is sent as a `Delete` key event to the canvas while
Ctrl and Alt are held; SDL3 reads the key's `code`, not whether the event is trusted
(`SDL_emscriptenevents.c`). The default profile is FreeRDP; the choice is shared by the
session panel and `keyboard.html`.

## Reconnect

A session comes back without a passkey prompt or a typed password, in the same page:

| Layer | When | How |
|---|---|---|
| FreeRDP's own | the network drops | `+auto-reconnect` (default; `-auto-reconnect` in Extra options turns it off): the same client tries again with its own settings |
| The page's | the client has ended after a lost connection | a new client in this page (`createFreeRDP()`), with the password kept in memory, after 2, 4, 8, 16, 30… s, up to 8 times; the bar says *Connection lost. Reconnecting in N s* |
| By hand | a session that hangs, or one that ended | **Reconnect** on the toolbar (it closes a running session's sockets first) or on the end bar |

FreeRDP's own reconnect shows a retry dialog. In a browser every SDL window draws on the
page's one canvas, so that dialog's window took over the session's canvas, and when it
closed it left the canvas 0 × 0 and no window with the keyboard focus: the picture stopped
and the keys went nowhere, while the mouse still worked (on one screen as on several). The
client since FreeRDP `release-20261026.3` opens no dialog window in a browser (our pull
request #13860; its messages go to the log), and test-reconnect and test-screens check the
canvas and the keys after a reconnect.

The password of the running session stays in the page's memory only: encrypted with AES-GCM
under a non-extractable `CryptoKey` made for it, never in storage. **Disconnect**, choosing
another host, a refused logon (no retry then) and closing the page drop it.

A new client per connection needs the WebAssembly client linked with `-sMODULARIZE=1
-sEXPORT_NAME=createFreeRDP` (and `HEAPU8` among `EXPORTED_RUNTIME_METHODS`): each call of
`createFreeRDP()` is a new runtime, with its own memory, threads and C globals. An older
client defines a global `Module` that runs `main()` once (`-sEXIT_RUNTIME=1`); with it the end
bar offers *Reload and connect*, and Connect asks for the passkey as before. Measured with the
CI xrdp session: FreeRDP's own retry starts, but the client ends about 0.1 s later (the SDL
main thread returns from `main()` and the runtime exits with the retrying thread), so today
the page's retry is the one that brings the session back.

## All screens

**All screens** on the toolbar spreads the remote desktop over every screen of this computer.
The button shows where the browser reports more than one screen (`screen.isExtended`) and has
the Window Management API (Chrome, Edge). It has two modes, the pair mstsc and FreeRDP's
clients offer. A click on **All screens ▾** asks which, in a small menu under the button;
the choice starts it (it is the click that full screen and the new window need) and is kept
as the host's setting, which *Session settings*, **All screens**, also shows and sets:

| Mode | The server sees | mstsc / FreeRDP |
|---|---|---|
| **Separate screens** (default) | a monitor per screen: a window maximizes on one, the panel stays on the primary one (this window's screen), and a window dragged off one screen comes out on the next, as on physical screens | `/multimon` |
| **One wide desktop** | one monitor as large as the screens' bounding box: a maximized window covers them all | `/span` |

On the page both modes are the same: one canvas as large as the bounding box, each window
showing its part. They differ only in the layout FreeRDP sends.

| Step | What happens |
|---|---|
| Click | `getScreenDetails()` lists the screens (the browser asks for permission once); this window goes full screen on its own screen |
| A window per other screen | `screen.html`, opened on that screen; its first click fills the screen (and does not reach the remote side). Browsers allow one new window per click, so with three screens **Next screen** opens the third |
| The desktop grows | the canvas is made as large as the bounding box of the screens in use and placed so that this window's screen shows its own part (`screens.js`); SDL follows the canvas's size and `/dynamic-resolution` sends the new size over the display channel |
| Picture | each window copies its part of the canvas whenever the canvas's capture stream has a new frame (so an idle desktop costs nothing) |
| Mouse and keys | each window hands its events back to the page, which gives them to SDL on the canvas at that point, as mouse and pointer events (SDL 3.2 and 3.4) |
| Captured mouse | under Pointer Lock the browser shows no cursor and the page draws the remote pointer itself (`#vcursor`), moved by the lock's `movementX/Y` across the whole canvas; `view()` tells each window where it is (canvas pixels, image, hot spot), and the window whose part holds it draws it too |
| Back to one | **One screen**, leaving full screen, closing a window (the desktop shrinks to the others) or a change of the screens |

**Separate screens, deep down.** FreeRDP's SDL client makes one window per SDL display for
`/multimon`, and a browser has one display and one canvas. So the client keeps its one window,
and on each resize `SdlContext::updateWindowList()` asks the page how the canvas is split:
`Module.freerdpMonitors()` returns the screens in use as fractions of the canvas, this window's
screen primary (`app.js`, `screensMonitors()`; FreeRDP's `sdl_monitors_emscripten.js`). Two or
more become as many monitors in the display channel's `DISPLAYCONTROL_MONITOR_LAYOUT_PDU`, so
xrdp makes as many RandR monitors (it allows 16), which the window manager maximizes into. The
connect itself carries one monitor (FreeRDP writes `TS_UD_CS_MONITOR` only with `/multimon`),
so a client that starts on a canvas already split, after **Reconnect** for example, sends the
layout at its first activation. That FreeRDP change is our pull request (not in upstream yet).

One limit, found by test-screens: after **Reconnect** the client sends the screens again, but
xrdp 0.10.6.1 and older drop a layout whose bounding box did not change (two 640 × 480
monitors after one 1280 × 480), so the session stays one wide monitor until the next resize.
xrdp's devel has the fix (5376e6de), and so do the release kit's xrdp packages (its "Latest"
release; 0.10.80+…, which upgrade the older xrdp-preview-* ones).

What it is not: screens of different sizes leave parts of the bounding box that no screen
shows (with Separate screens the server puts no window there; with One wide desktop it may).
The remote desktop has one scale, that of this window's screen; a screen with another pixel
ratio shows its part scaled.

Three browser details decide how it is built:

- SDL draws with WebGL, and a WebGL canvas reads back empty outside the frame that drew it
  unless its context keeps the drawing buffer (`preserveDrawingBuffer`, off by default;
  measured: `[0,0,0,0]` from `drawImage()` on an idle canvas, the right colour with it on). The
  page asks for it only where the browser sees more than one screen when the page loads.
- A canvas's capture stream has no frame for a canvas that is not drawn again, not even after
  `requestFrame()`, so the stream cannot carry the picture alone: a window opened on an idle
  desktop would stay black. It serves as the signal that something changed.
- SDL takes the canvas's size only once FreeRDP has made its window resizable (when the
  display channel is up, `sdl_disp.cpp`); a resize event before that is lost. While the
  screens are in use the page sends another one until the canvas has the size it is shown at.

## Get a server

Added on 2026-10-28. The client is no use without a server, and the site never said where to
get one. `server.html` says the page works with any RDP server (xrdp, gnome-remote-desktop,
Windows) and lists the release kit's tested xrdp, with Wayland sessions, from `install.json`,
which the kit writes next to the page when it publishes the site:

```json
{ "release": "<kit release>", "url": "<its GitHub release>",
  "server": [{ "name": "Fedora 45", "sessions": "GNOME, KDE, sway; Xorg with xorgxrdp",
               "command": "sudo dnf install …", "more": [{ "what": "Xorg session", "command": "…" }] }],
  "start": "sudo systemctl enable --now xrdp",
  "clients": [{ "platform": "Linux x86_64", "file": "sdl3-freerdp-….tar.xz", "url": "https://…" }] }
```

| Part | Decision |
|---|---|
| Distributions | A card per entry of `server` (name, sessions, its one command with Copy, the `more` commands under it), grouped by the name's first word (Debian, Ubuntu, Fedora) in the file's order, with a link to each group at the top |
| Start | the `start` command once, after the cards |
| Clients | on Get a client since 20261030.2 (below) |
| Windows | since 20261030.3: `install.json`'s `windows` (the kit's Windows host: FreeRDP's shadow server and freerdp-shadow-service) gets a section after Start it, with its install and remove commands and the archive; taken only with an https link and a command |
| macOS | since 20261102.1: `install.json`'s `mac` (the kit's macOS host: FreeRDP's shadow server as `FreeRDP-Shadow.app` with a LaunchAgent, kit fd5b633) gets a section after Windows: a card per processor (Apple Silicon, Intel) with its Terminal line, then the two permissions to allow (Screen & System Audio Recording, Accessibility) in the page's own words with the restart command alone (from `kickstart`, or the end of the kit's English `then`, after "run:"), the removal, both archives, and demo.json's `mac` video. An entry is taken only with a platform, an https link and a command |
| Videos | demo.json's `windows` under Windows, `mac` under macOS (the files next to the page in `demo/`, titles and captions as the kit wrote them); the splash (the Intro) shows every entry of `videos`, where the kit appends the same Mac video |
| Without the file | a missing, broken or empty `install.json` (a local build) leaves the page's one static line, a link to the kit's latest release. The cards replace that line only once the file has been read and checked, so the page never breaks |
| Safety | built with `textContent` only (the installed app requires Trusted Types); links only to `https:` addresses; an entry without a name or a command is skipped |
| Phone | long commands wrap inside their own box; no sideways scrolling at 390 px |

## Get a client

Added on 2026-10-30 (聪哥: Get a server held the client and its demo too, and Install as app
confused). Get a server had grown a second subject, the native clients, RDP Kit Client and its
videos, while the header's *Install as app* offered a path most visitors don't need as if it
were a main one. `client.html` puts the three ways to connect side by side, the usual one first:

| Way | What the page says |
|---|---|
| 1. In this browser | nothing to install; a web page cannot open TCP itself, so it reaches FreeRDP's server on Linux or Windows by WebTransport, and xrdp or a server behind SSH through a WebSocket gateway, with a link to Safety and tunnels |
| 2. As a Chrome app | connects with no gateway, but takes two Chrome flags and developer mode today, so *you probably don't need it*; the steps are on Install as app |
| 3. A native client | from `install.json`'s `clients`: the table, RDP Kit Client with its `uvx rdp-kit-client` line, demo.json's videos of it, *All files and checksums*; any other RDP client works too |

| Part | Decision |
|---|---|
| One script | `server.js` fills whichever page it is on (`#kit` on Get a server, `#native` on Get a client) from the same checked `install.json`; the videos are fetched on Get a client only |
| Without the file | as on Get a server: a missing or broken `install.json`, or one without clients, leaves the one static line to the kit's latest release |
| Header | Get a client replaces Install as app, right after Get a server, on every page |
| Install as app | the page stays (the form's Direct TCP links to it) and starts with *You probably don't need this.*, why, and a link to Get a client |

## Info and About

Decided on 2026-10-28: the toolbar's **Info** mixed the live session with what the client was
built with, and the codec details read as one confusing list. Now there are two cards:

| Card | Where | Shows |
|---|---|---|
| **Info** (`#info`, `app.js`) | toolbar, during a session; refreshed every second | Server, Transport, Resolution, Canvas, Video codecs (each with its colour, updates per second and bit rate), Screens, AV1 decoder (WebCodecs in hardware or software for the stream's profile, or dav1d once it fell back), H.264 decoder (hardware or software), Audio codec, AV1 frames, AV1 decode, Audio, Network in and out, Session (time) |
| **About** (`#aboutPanel`, `about.js`) | under the form before a session (as the Log is), and from the toolbar's **About** during one | Version (FreeRDP Web, from the IWA manifest), Engine (JSPI or Asyncify), and from the client's `MANIFEST`: FreeRDP (version and commit), SDL, a row per decoder (AV1: WebCodecs, fallback dav1d; H.264: WebCodecs; audio: Opus), the other libraries, the build date and Emscripten, the page's commit, local overrides; the kit's release from `RELEASE` |

A row whose file is missing (a local build has no `MANIFEST` or `RELEASE`) is left out.

## Languages

Added on 2026-10-28: English and Simplified Chinese, following the browser, English by default.
Japanese and French added on 2026-11-02 (聪哥's four languages).

| Part | Decision |
|---|---|
| Choice | the header's **Language** select, before Theme: Auto (the default), English, 中文, 日本語, Français, kept in this browser (`freerdp-web-lang`). Auto takes the first of `navigator.languages` that is one of the four, of any region: any `zh` (zh-TW and zh-HK too) gives Simplified Chinese, any `ja` Japanese, any `fr` (fr-CA, fr-BE…) French; a browser with none of them gets English. A change applies at once, no reload |
| English | the HTML and the scripts as written: in English `i18n.js` touches nothing, so the page reads exactly as before |
| Chinese | `web/i18n.js` holds the table. Leaf elements carry `data-i18n="key"` (and `data-i18n-attr` for title, aria-label, placeholder); a sentence with a link or bold text has a span per piece. Scripts translate what they build with `FreeRDPi18n.t(key, English, vars)` and redo it on `onChange()`. `<html lang="zh-Hans">` |
| Japanese, French | the tables `JA` and `FR` next to `ZH` in `web/i18n.js`, with the same keys and the same `{placeholders}` (a unit test holds them to it). Japanese: です/ます in sentences, 「」 around names; French: vous, a no-break space before `: ; ? !`, « » around names. `<html lang="ja">`, `<html lang="fr">` |
| Stays English | log lines, FreeRDP options, commands, paths, codec names, versions, install.json's sessions, the demos' titles and captions (demo.json), the release-note entries (a line in Chinese, Japanese or French says so), host names already stored ("My server") |
| Safety | `textContent` and `setAttribute` only (the installed app enforces Trusted Types) |

## Verification

| What | How | Result |
|---|---|---|
| Option mapping, overrides, keyboard actions, hosts (storage, migration, export, import), the screens' geometry, install.json, MANIFEST, the language choice and the Chinese table (no key missing, none unused) | `node --test web/tests/*.test.cjs` | 67 tests pass |
| English and Chinese: index.html and server.html in a zh-CN browser (Chinese, `lang="zh-Hans"`), every page in an en-US one exactly as written, the Language select both ways, a saved choice over the browser's, every page at 390 px in Chinese | `node test-i18n.mjs` | 34 checks pass |
| Get a server: cards grouped by family, every command with a Copy button that copies it, the start command, the clients, phone width; without install.json, or a broken one, only the link to the latest release; every header links to it | `node test-server.mjs` | 20 checks pass |
| Connection bridge with session settings, migration | `web/tests/bridge.test.cjs` | pass |
| The Log: it follows new lines while Auto-scroll is ticked (at first it is), unticking it, scrolling up and a selection stop that, also under a flood of lines, a selection survives new lines, Ctrl + A selects the log alone, Ctrl + C and Copy all copy it, the last session's log sits in a tab of its own after any end, a hand Disconnect too, announced only after an unexpected one | `node test-log.mjs <client dir>` | 38 checks pass (the session's look set by hand); by hand once in a real xrdp session: Ctrl + A held in the log does not reach the X server, and a real Disconnect leaves that session's lines in the tab |
| The page with the real client: hosts, export and import, the vault with virtual passkeys (a second passkey, the recovery code), settings, mstsc keys, phone width, About before a session | `node test-page.mjs <client dir>` | 43 checks pass without the demo media (2026-10-28, kit client web-20261027.6) |
| Reconnect: a dropped gateway, then the toolbar's Reconnect, against the CI xrdp session (no reload, no passkey, no typing; xrdp logs each login) | `PAGE=<page URL> node test-reconnect.mjs`, with a modular client | 6 checks pass, 3 runs in a row |
| Reconnect after the server ends the session: its window manager quits, xrdp logs it off; the end bar says the session ended, and Reconnect from it logs in again with a picture (FreeRDP's client does not exit after a clean end in a browser: the page ends the session 5 s after it) | part of `test-reconnect.mjs`; `XRDP=<container> XRDP_ADDR=<host:port>` for another xrdp | 11 checks pass in all; the three new ones fail with 20261026.6 |
| Capture ends with the session: captured, then FreeRDP's Disconnect hotkey (Right Alt + Right Shift + D); the mouse and the keys come back without a Ctrl + Alt and the page is back at the connect form; Info names the codec's colour and hardware or software decoding | `XRDP=<container> GATEWAY=<host:port> PAGE=<page URL> node test-capture.mjs` | 15 checks pass, twice; FreeRDP misses the test's chord about 1 run in 5 on a busy machine |
| All screens: two screens set by hand (`?screens=640x480+0+0,640x480+640+0`), the desktop grows to 1280 × 480, the second window shows the right half (an xterm there, compared pixel by pixel), its mouse and keys reach the server (X pointer position, keys held), closing it shrinks the desktop | `PAGE=<page URL> GATEWAY=<host:port> XRDP=<container> node test-screens.mjs` | 11 checks pass, 4 runs with JSPI and 3 with Asyncify |
| All screens, captured: with Pointer Lock emulated (headless Chrome refuses it) and the page's cursor on the second screen's part, that window draws it, and not once it is back on the page's screen | part of `test-screens.mjs` | 2 checks pass; both fail with 20261026.4 |
| All screens against a Wayland desktop through xrdp's wlup module, GNOME (Mutter backend) or KDE Plasma (KWin backend): one monitor at connect, Separate screens mid-session gives a monitor per screen with this window's (the right-hand) screen primary (GNOME's top bar, Plasma's panel), the session's windows staying on that screen (a dark window, compared pixel by pixel), also after Reconnect, and one again once the second window closes (GNOME's `DisplayConfig`, `kscreen-doctor`) | `./start-wlup-xrdp.sh <xrdp source dir> gnome\|kde`, then `DESKTOP=gnome\|kde PAGE=<page URL> node test-screens-wlup.mjs` | 5 checks pass on each desktop with xrdp's `feature-wlup-kwin-multimon` (release-20261026.4); without the multi-monitor changes the desktop keeps one wide monitor and two checks fail, and without .4's fix the windows move to the new screen and one fails |
| A full login | the release kit's `test/wasm-session.sh`: xrdp in a throwaway container, SSH, websockify | Xorg session and xterm started, screenshot shows the desktop |

Not verified yet:

- Whether *Save bandwidth* and *Reduce server load* measurably change bytes and server CPU
  with xrdp; measure both under the same workload before claiming a gain.
- The mstsc Ctrl + Alt + End → Ctrl + Alt + Delete path against a real server.
- Browser password saving across browsers and password-manager extensions.

Until 20261207 the client connected with `/cert:ignore`. Since then the page passes `/cert:tofu,deny`:
FreeRDP trusts a server's certificate the first time it meets that address and refuses a changed one
before any login; the page keeps FreeRDP's certificate store in localStorage (`web/certs.js`) and, on a
refusal, shows the trusted and the presented SHA-256 with an explicit "Trust the new certificate",
which pins the presented one to the host (Advanced). A pinned host connects with
`/cert:deny,fingerprint:sha256:<pin>` and gets no kept certificate. No exception for 127.0.0.1.
