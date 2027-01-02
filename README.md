# FreeRDP Web

**Lightning-fast remote desktop in your browser:** see and control your Linux, Windows or Mac
computer from anywhere, with FreeRDP's own server. On Linux each person can have a desktop of
their own. Nothing to install where you sit: the browser decodes the video (HEVC and AV1).

A gift from a hobby to the world, for VDI, HPC, AI, research and the community: free and
open source under the Apache License 2.0.

**[Open the page](https://congzhangzh.github.io/freerdp-web/)** ·
[Connect](#connect) · [Demos](#demos) · [Safety](#safety) · [Release notes](CHANGELOG.md) ·
[Release kit](https://github.com/congzhangzh/rdp-release-kit)

📖 **[The manual](https://github.com/congzhangzh/freerdp-web/blob/main/web/manual/freerdp-all-in-one-manual.en.pdf)**: one booklet. Also in [中文](https://github.com/congzhangzh/freerdp-web/blob/main/web/manual/freerdp-all-in-one-manual.zh.pdf) · [日本語](https://github.com/congzhangzh/freerdp-web/blob/main/web/manual/freerdp-all-in-one-manual.ja.pdf) · [français](https://github.com/congzhangzh/freerdp-web/blob/main/web/manual/freerdp-all-in-one-manual.fr.pdf).

🧭 **[The Solution Book](https://github.com/congzhangzh/freerdp-web/blob/main/web/manual/freerdp-all-in-one-solutions.en.pdf)**: five ways to a desktop that is somewhere else (home, a team, the family, two closed networks, the cloud), step by step. Also in [中文](https://github.com/congzhangzh/freerdp-web/blob/main/web/manual/freerdp-all-in-one-solutions.zh.pdf) · [繁體中文](https://github.com/congzhangzh/freerdp-web/blob/main/web/manual/freerdp-all-in-one-solutions.zh-Hant.pdf) · [日本語](https://github.com/congzhangzh/freerdp-web/blob/main/web/manual/freerdp-all-in-one-solutions.ja.pdf) · [français](https://github.com/congzhangzh/freerdp-web/blob/main/web/manual/freerdp-all-in-one-solutions.fr.pdf).

<table>
<tr>
<td width="50%"><a href="https://congzhangzh.github.io/freerdp-web/#web-soul"><img src="docs/media/web-soul.webp" alt="Soul, our own Linux desktop, in a browser"></a><br>
<b>Linux, with our own desktop, Soul</b><br>straight from the browser to port 3388: open, type, move windows, watch a video</td>
<td width="50%"><a href="https://congzhangzh.github.io/freerdp-web/#web-sesman-soul"><img src="docs/media/web-sesman-soul.webp" alt="A login starts Soul, the page is closed, the next login finds the same window"></a><br>
<b>The session manager: your desktop waits for you</b><br>one login starts it, closing the page leaves it running, the next login brings it back</td>
</tr>
</table>

## Connect

FreeRDP's own server listens on one port, **3388**. You need [uv](https://docs.astral.sh/uv/getting-started/installation/)
on the computers that run these commands. On Linux we last ran them on 25 December 2026, with server
20261224.3 and desktop app 20261225.3. On Windows and the Mac, each release's own tests install the
server and log in; a Mac may get a slightly older release. We didn't run two things for this page: the
SSH tunnel to a Windows PC or a Mac, and a login with the desktop app on Windows.

### Linux or Windows: straight from the browser

On the computer you want to reach. `192.0.2.10` is an example: put that computer's address in
your private network (a VPN or a mesh), never a public one.
On Linux, first log in to your desktop on that computer; without a running desktop there is no link yet. No desktop
on it at all? See below.

```sh
uvx rdp-kit-server install --bind 192.0.2.10 --enable-quic
uvx rdp-kit-server link
```

The second command prints a link. Open it in Chrome on your own computer (Edge should work too, we haven't tried it), type your password,
and press Connect. When the browser asks whether the page may reach your local network, choose Allow.
The page talks to the server itself, over WebTransport (QUIC): on Linux and Windows no gateway and no tunnel.

On Windows, run both commands in an administrator's PowerShell and add `--open-firewall` to the first: Windows'
firewall usually keeps other computers out. On a Mac the same commands are there, the second with `sudo` in front;
we haven't tried the browser's way there.

**A Linux server without a desktop:** the server can start one for you. With
[Soul](https://congzhangzh.github.io/freerdp-web/soul.html), our own small desktop:

```sh
sudo apt install pipewire wireplumber libxtst6   # Debian and Ubuntu: what the server itself needs
uv tool install soul-desktop
soul doctor                    # names the system packages that are missing, with the command
uvx rdp-kit-server install --bind 192.0.2.10 --enable-quic --mode headless
uvx rdp-kit-server desktop soul
```

There the first login has to come from the desktop app (`uvx rdp-kit-client`): it starts the desktop. After it,
`uvx rdp-kit-server link` prints the link for the browser.

We ran this part on an empty Debian 13 on 31 December 2026, with server and desktop app 20261231.3 and Soul 20261231.2,
up to the desktop and the printed link; the link itself we didn't open there.

- `uvx rdp-kit-server doctor` checks the server; a problem comes with its fix.
- A firewall on that computer must let port 3388 in, TCP and UDP: add `--open-firewall` to the
  install line.
- A plain `uvx rdp-kit-server install`, without those two options, listens only on its own computer
  (127.0.0.1). Then use the desktop app or a gateway, both through SSH, as below.

### Only through SSH

```sh
uvx rdp-kit-server install
```

The computer you want to reach needs its SSH server on. Run one line on your own computer, and press Ctrl-C there after
the session.

**With the browser.** An SSH tunnel carries only TCP. A browser can't speak plain TCP, so a small gateway stands in
between; our server on Linux brings its own, which only its own computer reaches:

```sh
ssh -N -L 13390:127.0.0.1:3390 user@server
```

Then open [the page](https://congzhangzh.github.io/freerdp-web/), put `127.0.0.1:13390` in Advanced as the gateway,
leave Server empty, and connect. The first time, the browser trusts the certificate it meets. To have it checked from
the start, run `uvx rdp-kit-server link` on the server: it prints the line above and a link that fills the page in and
names the certificate.

A server on Windows or a Mac, or an older one on Linux, doesn't bring it: there, two lines do the same
([Safety and tunnels](https://congzhangzh.github.io/freerdp-web/safety.html#gateway)).

**With the desktop app,** `uvx rdp-kit-client`, open `127.0.0.1:13388` after:

```sh
ssh -N -L 13388:127.0.0.1:3388 user@server
```

### By an ID, through a hub of your own

A preview: reach your computers by a nine-digit ID through a hub of your own, with the desktop app or right here
in the browser. How to set it up: [Reach it by an ID](https://github.com/congzhangzh/rdp-kit-server#reach-it-by-an-id-through-a-hub-of-your-own-a-preview) in rdp-kit-server's README.

### xrdp and other RDP servers

They need a gateway: see [xrdp, through SSH and websockify](#xrdp-through-ssh-and-websockify).

## Demos

Each demo is short and shows one thing. On [the page](https://congzhangzh.github.io/freerdp-web/#intro)
they stand in six groups, and **Next** leads through them:

1. **Soul Desktop:** [Soul](https://congzhangzh.github.io/freerdp-web/soul.html), our own Linux desktop, in the browser.
2. **Your computer from anywhere:** your Windows, Mac or Linux desktop.
3. **Work as if you were there:** for example your camera and USB devices on the remote computer.
4. **Sharp and fast:** the picture and its numbers.
5. **Ways to connect:** FreeRDP's server needs one port for all of them, 3388.
6. **Other servers:** xrdp, GNOME's own server and Windows' own Remote Desktop.

Click a clip to watch its video on the page; the Mac's has no video there right now. The videos are recorded by the
[release kit](https://github.com/congzhangzh/rdp-release-kit)'s CI on throwaway computers, with sound where
the computer has a sound card.

<table>
<tr>
<td width="50%"><a href="https://congzhangzh.github.io/freerdp-web/#windows-host"><img src="docs/media/windows-host.webp" alt="FreeRDP's shadow server on Windows Server 2025, in AV1"></a><br>
<b>FreeRDP Shadow + Windows Server 2025, AV1</b><br>the PC's own console session, shared by the shadow server as a Windows service</td>
<td width="50%"><img src="docs/media/mac-host.webp" alt="FreeRDP's shadow server on macOS, in AV1"><br>
<b>FreeRDP Shadow + macOS, AV1</b><br>the Mac's own screen; web video and WebGL side by side</td>
</tr>
<tr>
<td width="50%"><a href="https://congzhangzh.github.io/freerdp-web/#xrdp-gnome"><img src="docs/media/xrdp-gnome.webp" alt="xrdp with GNOME on Wayland, in AV1"></a><br>
<b>xrdp + GNOME Wayland, AV1</b><br>sesman starts a GNOME session per user; xrdp sends it in AV1 (4:4:4)</td>
<td width="50%"><a href="https://congzhangzh.github.io/freerdp-web/#xrdp-kde"><img src="docs/media/xrdp-kde.webp" alt="xrdp with KDE Plasma on Wayland, in AV1"></a><br>
<b>xrdp + KDE Plasma Wayland, AV1</b><br>KWin rendering in software, no GPU on the server</td>
</tr>
<tr>
<td width="50%"><a href="https://congzhangzh.github.io/freerdp-web/#xrdp-xfce"><img src="docs/media/xrdp-xfce.webp" alt="upstream xrdp with Xfce"></a><br>
<b>upstream xrdp + Xfce</b><br>Debian 13's own xrdp (0.10.1), reached over SSH and websockify</td>
<td width="50%"><a href="https://congzhangzh.github.io/freerdp-web/#gnome-remote-desktop"><img src="docs/media/gnome-remote-desktop.webp" alt="gnome-remote-desktop with GNOME on Wayland"></a><br>
<b>gnome-remote-desktop + GNOME Wayland</b><br>GNOME's own RDP server, headless</td>
</tr>
</table>

Our xrdp with GNOME on Wayland, sent in AV1 and decoded by the browser (unmute for sound):

https://github.com/user-attachments/assets/cfed0bd1-1bf8-4614-9800-f35469f1d236

The links are the demos' lasting addresses (the release kit's `build/site-anchors.json`; the
kit publishes the site). The clips are 8-second
animated WebP cuts of the videos (480px, 10 fps, 0.1 to 1.2 MB each), kept in
[`docs/media/`](docs/media). GitHub plays a video in a README only when it is uploaded to
GitHub itself (the `user-attachments` link above); a `<video>` tag is removed and other sites
are not allowed to serve media to the README. In the videos: Big Buck Bunny © Blender
Foundation, CC BY 3.0; WebGL Aquarium © Google, BSD.

## What it is

A web page that runs FreeRDP's SDL3 client, compiled to WebAssembly, to
connect to an RDP server from a browser. It keeps your saved hosts in the browser, and
their passwords, if you want, in a passkey protected vault ([`web/VAULT.md`](web/VAULT.md)).

A browser cannot open TCP connections. FreeRDP's server on Linux or Windows takes the page directly, by
WebTransport (QUIC), on its own port 3388, when it was installed with `--enable-quic`. On a Mac the same command is
there; we haven't tried it. xrdp, and a server you reach only through SSH, need a WebSocket gateway,
[websockify](https://github.com/novnc/websockify).

## How fast, measured

Where the browser has WebAssembly's JavaScript Promise Integration (JSPI, Chrome and Edge
137+), the page runs a build of the client made for it; other browsers get the Asyncify
build. Asyncify rewrites nearly every function so the stack can be unwound and rewound
around each wait; JSPI suspends inside the engine and leaves the code as compiled. The same
FreeRDP, linked both ways and nothing else different (headless Chrome 152, an xrdp session,
four sets of 6 to 12 runs per side):

| | Asyncify | JSPI | Change |
|---|---|---|---|
| Download, `sdl-freerdp.wasm` | 10.6 MB | 6.9 MB | −35 % |
| Connect (click → desktop's display channel up) | 511–567 ms | 359–384 ms | −29 to −33 % |
| Main-thread CPU, desktop idle | 2.7–4.2 % | 1.1–2.3 % | −45 to −65 % |
| Data received, xterm scrolling random text | 2230–2721 kB/s | 2543–2914 kB/s | 0 to +27 %, not claimed |

Every JSPI run connected sooner and idled lower than every Asyncify run of its set. The
method, the per-set numbers, and why the MessageChannel wake-up (9 to 16 µs per yield
against `setTimeout(0)`'s 4.1 ms, the one we chose) gains nothing yet are in [CHANGELOG.md, 20261025.1](CHANGELOG.md#202610251).

## The page

It runs at **https://congzhangzh.github.io/freerdp-web/**, published from this repository
only on purpose (*Run workflow* on a release tag, `<YYYYMMDD>.<N>`, with **publish**), after a login from the very files going live: [docs/hosting.md](docs/hosting.md).
The site is this repository's own; the [release kit](https://github.com/congzhangzh/rdp-release-kit)
pins this repository's releases (tags with a GitHub Release) for the client it builds.
Which browser features the page needs, and what stops working without each:
[docs/browsers.md](docs/browsers.md).

Open it with your server's link, or enter the server, user and password, and connect: the browser's
password manager keeps the password. The bar above the form keeps your hosts, each with its own
settings, and exports or imports them as a file (passwords only if you ask, encrypted with
a passphrase if you ask). **Session settings** choose sound, clipboard, the video codec
and a priority (save bandwidth, or reduce server load); **Advanced** holds the transport, the
gateway, Direct TCP for the installed app, the passkey vault and free-form FreeRDP options. The help pages
(`safety.html`, `manual.html`, `keyboard.html`, `server.html`, `client.html`, and `install.html`, linked from
`client.html`) sit next to it. **Manual** (`manual.html`) leads to the manual, one PDF booklet in each of four
languages, and to the solution book, five solutions in one book, in five. The site serves them itself
(`web/manual/`, made from the release kit's `docs/manual`). **Get a server** (`server.html`) lists FreeRDP's shadow
servers first, which share a computer's own screen (Linux, Windows, a Mac), then the release
kit's xrdp packages per distribution, and **Get a client** (`client.html`) the three ways to connect: this
page, the installed app, and the kit's native clients with RDP Kit Client and its videos. Both read
the `install.json` the kit writes next to the page when it publishes the site; without that
file (a local build) they link to the kit's latest release.

Why it looks and behaves this way: [docs/webui-design.md](docs/webui-design.md). Where it
is published, and why only on purpose: [docs/hosting.md](docs/hosting.md). The page speaks
English, 中文, 日本語 and Français (the header's Language select; Auto follows the browser).

## Safety

This is a hobby project, not written by security professionals. Keeping
your servers safe is up to you. The page's **Safety and tunnels** help
([`web/safety.html`](web/safety.html)) has the details; in short:

- **Never put RDP on the internet.** Let the server listen on 127.0.0.1 and reach it through
  SSH, or on an address in a private network (a VPN or a mesh). Never on a public address.
- **Run a gateway only for the session.** While a gateway listens on
  127.0.0.1, any web page open in the same browser could connect to it.
  The RDP server still asks for its own credentials, but the gateway
  itself checks nothing.
- **Keep a gateway on 127.0.0.1**, on both ends.

## xrdp, through SSH and websockify

<details>
<summary><b>The commands for xrdp, GNOME Remote Desktop and other RDP servers on port 3389</b></summary>

Let the RDP server listen on 127.0.0.1 only (for xrdp: `port=tcp://.:3389` in
`/etc/xrdp/xrdp.ini`).

### 1. Port → port: SSH and websockify together

With websockify on the server (Debian/Ubuntu: `apt install websockify`,
Fedora: `dnf install python3-websockify`), one ssh command does both, and
your computer needs nothing but ssh, which Windows 10/11, macOS and Linux
include:

```sh
ssh -tt -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes \
    -L 127.0.0.1:3390:127.0.0.1:3391 user@server websockify 127.0.0.1:3391 127.0.0.1:3389
```

Then open the page, put `127.0.0.1:3390` in Advanced as the gateway, and connect. Ctrl-C in the ssh
window ends the gateway.

On Debian and Ubuntu, xrdp may be unable to read its own key. If the page says that the server
offers no safe encryption, run the two commands it shows on the server, then connect again.

These details in that line matter:

- `websockify 127.0.0.1:3391 …` listens on the server's loopback only (3390 there is our own
  server's web gateway, if that server runs beside xrdp); `websockify 3391 localhost:3389` would offer the
  bridge to the network.
- `-tt` always gives websockify a terminal (even when ssh has none), so it gets
  the hang-up signal and ends when the connection ends;
  without it, websockify keeps running on the server.
- `ServerAliveInterval=30` with `ServerAliveCountMax=3` ends a tunnel whose network died
  within about 90 seconds instead of leaving it hanging; `ExitOnForwardFailure=yes` makes
  ssh stop with an error when port 3390 is taken on your computer, instead of logging in
  without the forward.
- A server you cannot reach directly, only through another host: add `-J user@jumphost`.

When the page comes from a web site (for example GitHub Pages), Chrome asks
whether the site may access other apps and services on this device. Allow
it: that is how the page reaches the gateway on 127.0.0.1 (Chrome's Local
Network Access protection; it blocks the connection otherwise, with
`ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS` in the browser console).

[`rdp-gateway.sh`](rdp-gateway.sh) runs the same line:

```sh
./rdp-gateway.sh user@server            # RDP on the server's port 3389
./rdp-gateway.sh user@server 3388       # another RDP port
```

If websockify already runs on the server (on its 127.0.0.1:3391), a plain
forward is enough: `ssh -N -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes -L 127.0.0.1:3390:127.0.0.1:3391 user@server`.

<details>
<summary><b>Advanced: 2. port → socket, 3. socket → socket</b> (Unix sockets on the server)</summary>

Loopback keeps the network out, but not the server's other local users: any account on
that machine can reach 127.0.0.1:3389 and :3391. A Unix socket is a file with an owner and
a mode, so only the users it allows can open it. Your computer's side stays `127.0.0.1:3390`.

**Once, on the server**, for 2 and 3: xrdp moves from TCP to a socket in a setgid directory
of your group.

```sh
echo "d /run/xrdp-ws 2750 root $(id -gn) -" | sudo tee /etc/tmpfiles.d/xrdp-ws.conf
sudo systemd-tmpfiles --create /etc/tmpfiles.d/xrdp-ws.conf
sudo sed -i 's#^\( *\)port=\(tcp://[^ ]*:\)\{0,1\}3389 *$#\1port=unix://./run/xrdp-ws/xrdp.socket#' /etc/xrdp/xrdp.ini
sudo systemctl restart xrdp
```

**2. Port → socket**: websockify on 127.0.0.1:3391, xrdp on the socket. xrdp listens on no
TCP port; websockify still does while the tunnel runs (3 closes that).

```sh
ssh -tt -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes \
    -L 127.0.0.1:3390:127.0.0.1:3391 user@server websockify 127.0.0.1:3391 --unix-target=/run/xrdp-ws/xrdp.socket
```

**3. Socket → socket**: nothing listens but sshd. websockify's socket goes to
`/run/user/<ID>` (yours only); the first ssh fetches the ID, so it is never typed (bash or zsh):

```sh
S=user@server; R=$(ssh "$S" id -u) && ssh -tt -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes \
    -L 127.0.0.1:3390:/run/user/$R/rdp-ws.sock "$S" \
    websockify --unix-listen=/run/user/$R/rdp-ws.sock --unix-target=/run/xrdp-ws/xrdp.socket
```

The page's **Safety and tunnels** help has the details.

</details>

### Without websockify on the server

`./rdp-gateway.sh --local user@server` forwards the RDP port over SSH and
runs websockify on your computer (`pip install websockify`).

</details>

## Working on the page

The page needs no build: `site.sh` lays this checkout's `web/` over a client someone already
built, in a second or two.

```sh
./site.sh                                  # the release kit's newest tested client (cached)
./site.sh kit:<page commit>                # the client the kit built for that page commit
./site.sh ../rdp-release-kit/dist/wasm/web # a local build of the kit
python3 serve.py 8180 dist/site            # then open http://localhost:8180
node test-page.mjs dist/site               # or test it in Chrome
```

The kit's clients are its pre-releases `web-<YYYYMMDD>.<N>-<kit commit>` (titled with the page commit; `web-<page commit>-<kit commit>` before 21 October 2026), each built and tested
(a browser login to xrdp) before it is uploaded, and never replaced afterwards: a new build of
the same page is a new pre-release. [`kit-release.sh`](kit-release.sh) finds the newest one (or
the newest for a page commit); `site.sh` checks its SHA-256 and keeps it in
`~/.cache/freerdp-web`, with the splash's demo videos.

## Building

`build-wasm-vault.sh` builds the WebAssembly client for the page:

```sh
docker build -t freerdp-wasm-vault-toolchain -f Dockerfile.wasm-vault .
WASM_DEPS=<dependency prefix> bash build-wasm-vault.sh <FreeRDP source dir>
python3 serve.py 8180 dist
```

## Testing

| Test | Needs | Command |
|---|---|---|
| Unit tests: vault, connection bridge, session options, keyboard, install.json, MANIFEST, languages | Node 20+ | `node --test web/tests/*.test.cjs` |
| Reconnect against the CI xrdp session: a dropped gateway, then the toolbar's Reconnect | Node 22+, Chrome, `uvx websockify`, the `grd-wasm-xrdp-ci` container, a modular client served by `serve.py` | `PAGE=http://localhost:<port>/index.html node test-reconnect.mjs` |
| Get a server and Get a client: the cards and the clients from a sample `install.json` (`test-server-install.json`), the Copy buttons, RDP Kit Client's videos, the link that replaces them without the file, every page's header | Node 22+, Chrome | `node test-server.mjs` |
| The four languages: the pages in an en-US, a zh-CN, a ja-JP and a fr-FR browser, the Language select, English exactly as written, phone width | Node 22+, Chrome | `node test-i18n.mjs` |
| The Log: following, Pause, selecting and copying, with real mouse and key events | Node 22+, Chrome, a built client (`sdl-freerdp.js` and `.wasm`) | `node test-log.mjs <client dir>` |
| The page with the real client, no server | Node 22+, Chrome, a built client (`sdl-freerdp.js` and `.wasm`) | `node test-page.mjs <client dir>` |
| A full login: xrdp in a throwaway container, reached over SSH and websockify | Docker or Podman; the [release kit](https://github.com/congzhangzh/rdp-release-kit) with its Debian 13 xrdp packages built | `PAGE_SRC=<this checkout> ./build-wasm.sh`, then `test/wasm-session.sh dist/wasm/web <this checkout>/rdp-gateway.sh` in the kit |

`test-page.mjs` starts nothing that listens: Chrome answers the page's requests itself
(DevTools Fetch interception) with the headers the client's threads need, and the
connection goes to a port where nothing listens. Its screenshots and log go to `out/`.
The client directory can be the release kit's `dist/wasm/web` or an unpacked
`freerdp-web-*.zip` from its releases. Changes: [CHANGELOG.md](CHANGELOG.md).

## License

The page and its scripts are licensed under the Apache License 2.0: see
[LICENSE](LICENSE) and [NOTICE](NOTICE). The FreeRDP client it loads keeps its own licences.
