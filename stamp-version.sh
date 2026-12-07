#!/bin/bash
# stamp-version.sh <site dir> <version>: one version on every page script and stylesheet the site's
# pages load (<script src="x.js"> -> x.js?v=<version>, ui.css likewise). engine.js hands its own
# query to the client (sdl-freerdp.js?v=<version>, and its workers inherit it), so one release loads
# one set of files: a browser never runs a cached app.js of one release with the sdl-freerdp.js of
# another (the clipboard's "_emscripten_stack_get_current is not a function", 2026-12-07). Run it
# on the copy that is served, never on web/ itself; the version is the release (the kit's, or this
# page's tag). coi-serviceworker.js keeps its URL: it registers itself as the service worker by it.
# Idempotent: a stamped tag is left alone.
set -euo pipefail
d=${1:?site dir}; v=${2:?version}
[[ $v =~ ^[A-Za-z0-9._-]+$ ]] || { echo "stamp-version.sh: a version of letters, digits, . _ - only: $v" >&2; exit 2; }
n=0
for f in "$d"/*.html; do
  [ -f "$f" ] || continue
  sed -E -i \
    -e "s#<script src=\"([A-Za-z0-9_-]+\.js)\"></script>#<script src=\"\1?v=$v\"></script>#g" \
    -e "s#<script src=\"coi-serviceworker\.js\?v=$v\"></script>#<script src=\"coi-serviceworker.js\"></script>#g" \
    -e "s#<link rel=\"stylesheet\" href=\"([A-Za-z0-9_-]+\.css)\">#<link rel=\"stylesheet\" href=\"\1?v=$v\">#g" "$f"
  n=$((n + 1))
done
echo "stamped $n pages in $d with ?v=$v"
