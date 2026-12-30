#!/usr/bin/env bash
# Every film there is, one after another, and at the end the names of those that are red.
#
# Most films are played by nobody until somebody needs one, and a rule that changed in
# the meantime makes them tell an old story. Play them all now and then: a night's work
# for a small machine (about 190 films, a minute or two each).
#
#   ./e2e/run-all.sh                    all of them
#   ./e2e/run-all.sh coop-late mouse    these
#
# Env: PORT (4189), JOBS (1; how many at a time), LIMIT (1500; seconds for one film),
# NO_BUILD=1 to film the dist/ that is there. Logs, stills and films: e2e/output/all/<film>/.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
PORT="${PORT:-4189}"
export ALL="$PWD/e2e/output/all" LIMIT="${LIMIT:-1500}"
mkdir -p "$ALL"

# Not films: what they share, and the few that want another build or a word on the
# command line. Those have a script or a line of usage of their own.
NOT_FILMS='lib crew pads read-square record-feature udp-road ws-lib ws-fault-proxy
  after-a-deploy beta-room-isolation share-button state-link-roundtrip
  weapon-combos-readme weapon-mod-fire weapon-zoom-sheet'
if (($#)); then films=("$@"); else
  mapfile -t films < <(ls e2e/*.mjs | xargs -n1 basename -s .mjs | grep -vxF "$(tr -s ' ' '\n' <<<"$NOT_FILMS")")
fi

[ -n "${NO_BUILD:-}" ] || pnpm exec vite build >/dev/null || exit 1
# A film that knows this morning's rule, against last night's build, is red for nothing.
built=$(stat -c %Y dist/index.html 2>/dev/null || stat -f %m dist/index.html 2>/dev/null || echo 0)
if ((built < $(git log -1 --format=%ct -- src public))); then echo "dist/ is older than the last change in src/: leave out NO_BUILD" >&2; fi
node_modules/.bin/vite preview --port "$PORT" --strictPort >"$ALL/server.log" 2>&1 &
SERVER=$! # vite itself: a kill of pnpm would leave it sitting on the port
trap 'kill $SERVER 2>/dev/null' EXIT
for _ in $(seq 30); do curl -sf -o /dev/null "http://localhost:$PORT/" && break; sleep 1; done
kill -0 $SERVER 2>/dev/null || { cat "$ALL/server.log" >&2; exit 1; }

# Some are shown a world made for them beforehand.
declare -A STAGED=(
  [rooms-shots]='rooms-tour rooms-fixtures' [rooms-tour]='rooms-tour rooms-fixtures'
  [prop-lineup-shots]='prop-lineup prop-lineup' [prop-room-shots]='prop-rooms prop-rooms'
  [indoor-complex]='indoor-tour indoor-fixtures' [salvage-tour]='salvage-tour salvage-fixtures'
  [levelgen-tour]='levelgen-tour tour-fixtures'
)
play() {
  local out="$ALL/$1" from=$SECONDS
  mkdir -p "$out"
  E2E_OUT="$out" timeout "$LIMIT" node "e2e/$1.mjs" >"$out/log.txt" 2>&1
  local code=$?
  echo "$code $1 $((SECONDS - from))s" | tee -a "$ALL/results.txt"
}
export -f play

: >"$ALL/results.txt"
served=() alone=()
for film in "${films[@]}"; do
  if [ -n "${STAGED[$film]:-}" ]; then
    read -r gen dir <<<"${STAGED[$film]}"
    pnpm exec tsx "scripts/test/gen-$gen.mts" "$ALL/$film/$dir" >/dev/null || echo "$film: no world to show" >&2
  fi
  # Those with a relay of their own start and stop it, on one port: never two at once.
  if grep -qE "from '\./(crew|ws-lib)\.mjs'" "e2e/$film.mjs"; then alone+=("$film"); else served+=("$film"); fi
done
export INDOOR_FIXTURES="$ALL/indoor-complex/indoor-fixtures" INDOOR_OUT="$ALL/indoor-complex"
((${#served[@]})) && printf '%s\n' "${served[@]}" | BASE_URL="http://localhost:$PORT" xargs -P "${JOBS:-1}" -I{} bash -c 'play {}'
for film in "${alone[@]}"; do play "$film"; done

red="$(grep -v '^0 ' "$ALL/results.txt")"
[ -z "$red" ] && echo "All green (${#films[@]})." && exit 0
echo "Red (e2e/output/all/<film>/log.txt says why; 124 is out of time):"
echo "$red"
exit 1
