#!/bin/sh
# T406's captures and checks (a study's outcome: Needs work, Go ahead, Drop; the Decided fold; Make a study on a thread;
# 1440 and 390, dark and light), before and after, in one PC job:
#   HEAVY_ENV=T406_BEFORE T406_BEFORE=<a commit of main the PC has> \
#     ringmaster heavy t406 --kind capture --on pc --out <out> sh board/e2e/t406-pc.sh <out>
# Builds this tree's page and main's (T406_BEFORE, unpacked into a scratch folder); for each, starts that tree's fixture
# server on its build with the sample state plus e2e/t339-questions.json's threads and e2e/t406-studies.json's studies
# (FIXTURE_STATE), and runs this tree's t406-capture.mjs into <out>/captures (before.txt, after.txt), the same script
# both times. Main's build ignores the rounds, the decided and the outcome buttons (it has none of them).
set -u
out=${1:?usage: t406-pc.sh <out>}
before=${T406_BEFORE:?T406_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t406-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
log=$(mktemp)
state=$(mktemp --suffix=.json)
node -e 'const fs=require("fs"),[a,b,c,o]=process.argv.slice(1),r=f=>JSON.parse(fs.readFileSync(f,"utf8")),s=r(a);s.questions=r(b).questions;const t=r(c);s.studies=t.studies;s.studiesArchived=t.studiesArchived;s.studiesDecided=t.studiesDecided;s.watch={...s.watch,runs:[]};fs.writeFileSync(o,JSON.stringify(s))' \
  "$root/board/e2e/fixture/state.json" "$root/board/e2e/t339-questions.json" "$root/board/e2e/t406-studies.json" "$state" || exit 1
server=
stop() { [ -n "$server" ] && { kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; server=; }; }
trap 'stop; rm -rf "$main" "$log" "$state"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t406-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t406-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
# serve <tree>: that tree's fixture server on its own build, a free port; its PID in $server, its port in $port
serve() {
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
serve "$main"
node e2e/t406-capture.mjs "http://localhost:$port/" "$out/captures" before >"$out/before.txt" 2>&1; b=$?
stop
serve "$root"
node e2e/t406-capture.mjs "http://localhost:$port/" "$out/captures" after >"$out/after.txt" 2>&1; a=$?
stop
cat "$out/before.txt" "$out/after.txt"
echo "t406-pc: before $b, after $a"
[ "$b" -eq 0 ] && [ "$a" -eq 0 ]
