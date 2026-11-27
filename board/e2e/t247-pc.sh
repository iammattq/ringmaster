#!/bin/sh
# T247: the README's pictures (docs/images/), from the fixture's sample project, in one job on the PC:
#   ringmaster heavy t247-shots --kind capture --on pc --out <out> sh board/e2e/t247-pc.sh <out>
# 1. this tree's page (pnpm build); t247-capture.mjs into <out>: the four shots and the launch loop's frames;
# 2. ffmpeg: the frames into <out>/launch.gif, 720 px wide, 25 fps, looping (one palette for the whole loop).
set -u
out=${1:?usage: t247-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t247-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
node e2e/t247-capture.mjs "$out" dist >"$out/capture.txt" 2>&1; cap=$?
cat "$out/capture.txt"
gif=1
if [ "$cap" -eq 0 ]; then
  ffmpeg -v error -y -framerate 25 -i "$out/launch/f%03d.png" \
    -vf "scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=5" \
    -loop 0 "$out/launch.gif" && gif=0
  [ "$gif" -eq 0 ] && ls -l "$out/launch.gif"
fi
echo "t247-pc: capture $cap, gif $gif"
[ "$cap" -eq 0 ] && [ "$gif" -eq 0 ]
