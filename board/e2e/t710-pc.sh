#!/bin/sh
# Use the same landing inputs and browser script on both builds.
set -u
out=${1:?usage: t710-pc.sh <out>}
before=${2:?pass the base commit}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t710-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
log=$(mktemp)
state=$(mktemp --suffix=.json)
export FIXTURE_NOW=2026-12-07T15:00:00.000Z
server=
stop() { [ -n "$server" ] && { kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; server=; }; }
trap 'stop; rm -rf "$main" "$log" "$state"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t710-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t710-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
serve() {
  node e2e/t710-capture.mjs fixture "$state" "$1" "$phase" || exit 1
  : >"$log"
  FIXTURE_STATE="$state" FIXTURE_DIST="$1/board/dist" node "$1/board/e2e/fixture-server.mjs" >"$log" 2>&1 &
  server=$!
  port=
  i=0
  while [ -z "$port" ] && [ "$i" -lt 100 ]; do
    port=$(sed -n '1s|.*localhost:\([0-9][0-9]*\).*|\1|p' "$log")
    [ -n "$port" ] || { sleep 0.1; i=$((i + 1)); }
  done
  [ -n "$port" ] || { echo "fixture server didn't start:"; cat "$log"; exit 1; }
}
for phase in third near over rerun; do
  serve "$main"
  node e2e/t710-capture.mjs "http://localhost:$port/" "$out/captures" before "$phase" || exit 1
  stop
  serve "$root"
  node e2e/t710-capture.mjs "http://localhost:$port/" "$out/captures" after "$phase" || exit 1
  stop
done
ffmpeg -v error -y -framerate 1 -i "$out/tick%d.png" -vf 'split[a][b];[a]palettegen[p];[b][p]paletteuse' -loop 0 "$out/captures/timer.gif"
