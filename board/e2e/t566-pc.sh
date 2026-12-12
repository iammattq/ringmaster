#!/bin/sh
# T566's dry run on the PC, one job: this tree's board page built and its real server (core/board/server.mjs), over a
# stand-in root for each registered project (its name and data folder, empty queues: no project's data leaves the
# laptop), then e2e/t566-live.mjs: New task with Fable on each, and a keyless post refused.
#   HEAVY_ENV=T566_PROJECTS T566_PROJECTS="alpha=private beta=docs …" \
#     ringmaster heavy t566-dry --kind capture --on pc --out <out> sh board/e2e/t566-pc.sh <out>
set -u
out=${1:?usage: t566-pc.sh <out>}
projects=${T566_PROJECTS:?T566_PROJECTS: name=dataDir pairs}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t566-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
tmp=$(mktemp -d)
server=
trap '[ -n "$server" ] && kill "$server" 2>/dev/null; rm -rf "$tmp"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
roots= args=
for pair in $projects; do
  name=${pair%%=*} data=${pair#*=}
  r="$tmp/$name"
  mkdir -p "$r/.ringmaster" "$r/$data"
  printf '{"name":"%s","dataDir":"%s"}\n' "$name" "$data" >"$r/.ringmaster/config.json"
  echo '[]' >"$r/$data/next.json"
  echo '{"decide":[],"look":[],"run":[]}' >"$r/$data/decisions.json"
  roots="$roots${roots:+,}\"$r\""
  args="$args $name=$r/$data"
done
printf '{"designer":"Sam","projects":[%s]}\n' "$roots" >"$tmp/machine.json"
log="$tmp/server.log"
env RINGMASTER_CONFIG="$tmp/machine.json" RINGMASTER_HARNESS="$tmp/h" RINGMASTER_STATE="$tmp/state" RINGMASTER_STATE_ROOT="$tmp/state" \
  RINGMASTER_BOARD_PORT=0 RINGMASTER_BOARD_DIST="$root/board/dist" RINGMASTER_NOTIFY=off RINGMASTER_ASKER=off \
  node "$root/core/board/server.mjs" >"$log" 2>&1 &
server=$!
port= i=0
while [ -z "$port" ] && [ "$i" -lt 100 ]; do
  port=$(sed -n 's|.*localhost:\([0-9][0-9]*\).*|\1|p' "$log" | head -1)
  [ -n "$port" ] || { sleep 0.1; i=$((i + 1)); }
done
[ -n "$port" ] || { echo "t566-pc: the board didn't start:"; cat "$log"; exit 1; }
# shellcheck disable=SC2086
node e2e/t566-live.mjs "http://localhost:$port/" "$out/captures" $args; rc=$?
echo "t566-pc: exit $rc"
exit "$rc"
