#!/bin/sh
# T639's before and after (t639-capture.mjs) in one PC job (t633-pc.sh's, its scripts swapped):
#   HEAVY_ENV=T639_BEFORE T639_BEFORE=$(git rev-parse main) \
#     ringmaster heavy t639 --kind capture --on pc --out <out> sh board/e2e/t639-pc.sh <out>
# Builds this tree's page and main's (T639_BEFORE, unpacked into a scratch folder); for each, writes the capture state
# with that tree's core/board/ideas.mjs (t639-state.mjs), starts that tree's fixture server on its build with it, and
# runs this tree's t639-capture.mjs into <out>, the same script both times, the clock pinned to the fixture's.
set -u
out=${1:?usage: t639-pc.sh <out>}
before=${T639_BEFORE:?T639_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t639-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
log=$(mktemp)
server=
stop() { [ -n "$server" ] && { kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; server=; }; }
trap 'stop; rm -rf "$main" "$log"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# the before: a commit this clone has, or a tar of one (git archive <commit> > x.tar, for a base the PC's clone lacks:
# T639 stacks on T632, not on main yet)
case "$before" in
  *.tar) case "$before" in /*) ;; *) before="$root/$before" ;; esac
    tar -x -C "$main" -f "$before" || { echo "t639-pc: no tar $before here"; exit 1; } ;;
  *) git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t639-pc: no commit $before here"; exit 1; } ;;
esac
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t639-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
now=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).recordedAt)' "$root/board/e2e/fixture/ideas.json")
# serve <tree>: the capture state from that tree's ideas.mjs, served by that tree's fixture server on its own build
serve() {
  node e2e/t639-state.mjs "$1" "$out/state-$2.json" || exit 1
  : >"$log"
  FIXTURE_NOW="$now" FIXTURE_STATE="$out/state-$2.json" FIXTURE_DIST="$1/board/dist" node "$1/board/e2e/fixture-server.mjs" >"$log" 2>&1 &
  server=$!
  port=
  i=0
  while [ -z "$port" ] && [ "$i" -lt 100 ]; do
    port=$(sed -n '1s|.*localhost:\([0-9][0-9]*\).*|\1|p' "$log")
    [ -n "$port" ] || { sleep 0.1; i=$((i + 1)); }
  done
  [ -n "$port" ] || { echo "fixture server didn't start:"; cat "$log"; exit 1; }
}
serve "$main" before
node e2e/t639-capture.mjs "http://localhost:$port/" "$out" before >"$out/before.txt" 2>&1; b=$?
stop
serve "$root" after
node e2e/t639-capture.mjs "http://localhost:$port/" "$out" after >"$out/after.txt" 2>&1; a=$?
stop
cat "$out/before.txt" "$out/after.txt"
echo "t639-pc: before $b, after $a"
[ "$b" -eq 0 ] && [ "$a" -eq 0 ]
