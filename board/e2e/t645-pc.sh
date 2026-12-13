#!/bin/sh
# T645's captures (the Workers popover's Default harness and the + window's agent pick, 1440 dark; t645-capture.mjs),
# before (main) and after, in one PC job, on t414-pc.sh's shape: a Claude PM, every harness installed:
#   HEAVY_ENV=T645_BEFORE T645_BEFORE=<a commit of main the PC has> \
#     ringmaster heavy t645-cap --kind capture --on pc --out <out> sh board/e2e/t645-pc.sh <out>
set -u
out=${1:?usage: t645-pc.sh <out>}
before=${T645_BEFORE:?T645_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t645-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
log=$(mktemp)
state=$(mktemp --suffix=.json)
node -e '
const fs = require("fs"), [a, o] = process.argv.slice(1), s = JSON.parse(fs.readFileSync(a, "utf8"));
s.pm = { ...(s.pm || {}), state: "idle", since: Date.now() - 60000, harness: "claude", model: "opus", tokens: 42000, cost: null };
s.pmConfig = { harness: "claude", model: "opus" };
s.workerHarness = "pm";
s.harnesses = { claude: true, agy: true, codex: true };
fs.writeFileSync(o, JSON.stringify(s));
' "$root/board/e2e/fixture/state.json" "$state" || exit 1
server=
stop() { [ -n "$server" ] && { kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; server=; }; }
trap 'stop; rm -rf "$main" "$log" "$state"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t645-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t645-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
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
node e2e/t645-capture.mjs "http://localhost:$port/" "$out/captures" before >"$out/before.txt" 2>&1; b=$?
stop
serve "$root"
node e2e/t645-capture.mjs "http://localhost:$port/" "$out/captures" after >"$out/after.txt" 2>&1; a=$?
stop
cat "$out/before.txt" "$out/after.txt"
echo "t645-pc: before $b, after $a"
[ "$b" -eq 0 ] && [ "$a" -eq 0 ]
