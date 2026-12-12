#!/bin/sh
# T647's before and after (t647-capture.mjs) in one PC job (t644-pc.sh's shape):
#   HEAVY_ENV=T647_BEFORE T647_BEFORE=$(git rev-parse main) \
#     ringmaster heavy t647 --kind capture --on pc --out <out> sh board/e2e/t647-pc.sh <out>
# Builds this tree's page and main's (T647_BEFORE, unpacked into a scratch folder); serves each with this tree's fixture
# server on the ideas fixture with Your work empty (no decides, looks, runs, alarms or answers waiting: written here), and
# runs this tree's t647-capture.mjs into <out>, the same script both times, the clock pinned to the fixture's. Then
# ffmpeg makes <out>/motion.gif from the after's open and fold strips (a frame every 40 ms of the motion: 25 fps plays
# it at its real speed), and motion-slow.gif at a quarter of it.
set -u
out=${1:?usage: t647-pc.sh <out>}
before=${T647_BEFORE:?T647_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t647-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
log=$(mktemp)
state=$(mktemp --suffix=.json)
server=
stop() { [ -n "$server" ] && { kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; server=; }; }
trap 'stop; rm -rf "$main" "$log" "$state"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t647-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t647-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
node -e '
const fs = require("fs"), s = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
s.queue = { ...s.queue, decide: [], look: [], run: [], hidden: {} };
s.watch = { ...s.watch, runs: [] };
s.questions = (s.questions ?? []).map(q => ({ ...q, read: true }));
fs.writeFileSync(process.argv[2], JSON.stringify(s));
console.log(s.recordedAt);' "$root/board/e2e/fixture/ideas.json" "$state" >"$log" || exit 1
now=$(cat "$log")
serve() {
  : >"$log"
  FIXTURE_NOW="$now" FIXTURE_STATE="$state" FIXTURE_DIST="$1/board/dist" node "$root/board/e2e/fixture-server.mjs" >"$log" 2>&1 &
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
node e2e/t647-capture.mjs "http://localhost:$port/" "$out" before >"$out/before.txt" 2>&1; b=$?
stop
serve "$root"
node e2e/t647-capture.mjs "http://localhost:$port/" "$out" after >"$out/after.txt" 2>&1; a=$?
stop
cat "$out/before.txt" "$out/after.txt"
g=0
if [ -d "$out/strip-open" ] && command -v ffmpeg >/dev/null; then
  seq=$(mktemp -d)
  n=0
  # the open, a still beat (its last frame held 0.8 s), the fold, a still beat
  for f in "$out"/strip-open/f*.png; do cp "$f" "$seq/$(printf %04d $n).png"; n=$((n + 1)); done
  last=$(ls "$out"/strip-open/f*.png | tail -1); k=0; while [ $k -lt 20 ]; do cp "$last" "$seq/$(printf %04d $n).png"; n=$((n + 1)); k=$((k + 1)); done
  for f in "$out"/strip-close/f*.png; do cp "$f" "$seq/$(printf %04d $n).png"; n=$((n + 1)); done
  last=$(ls "$out"/strip-close/f*.png | tail -1); k=0; while [ $k -lt 20 ]; do cp "$last" "$seq/$(printf %04d $n).png"; n=$((n + 1)); k=$((k + 1)); done
  pal="scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4"
  ffmpeg -v error -y -framerate 25 -i "$seq/%04d.png" -vf "$pal" -loop 0 "$out/motion.gif" || g=1
  ffmpeg -v error -y -framerate 6.25 -i "$seq/%04d.png" -vf "$pal" -loop 0 "$out/motion-slow.gif" || g=1
  rm -rf "$seq"
  ls -l "$out"/motion*.gif
else
  echo "t647-pc: no strips or no ffmpeg: no GIF"
fi
echo "t647-pc: before $b, after $a, gif $g"
[ "$b" -eq 0 ] && [ "$a" -eq 0 ]
