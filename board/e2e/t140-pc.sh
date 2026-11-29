#!/bin/sh
# T140's checks, frames and captures, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t140-suite --kind capture --on pc --out <out> sh board/e2e/t140-pc.sh <out>
# The suite (suite.sh) into <out>/suite.txt; the board typecheck into <out>/types.txt; the thinking mark's frame strip
# (t140-frames.mjs) into <out>/frames; on this branch's sample build sample-check.mjs into <out>/sample and
# t140-capture.mjs (the board's waits on the PM, 1440 and 402, dark and light) into <out>/captures. Each step runs
# regardless; exits non-zero if any failed. t140-video.mjs records the Assessing… line moving (1440, light and dark,
# plain and 4x) into <out>/video. T140_ONLY=frames: the frame strip alone; T140_ONLY=video: the build and the videos.
set -u
out=${1:?usage: t140-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
suite=0 types=0 sample=0 frames=0 captures=0 video=0
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
touch "$out/frames.txt" "$out/video.txt"
[ "${T140_ONLY:-}" != video ] && { node e2e/t140-frames.mjs "$out/frames" >"$out/frames.txt" 2>&1; frames=$?; }
if [ "${T140_ONLY:-}" = video ]; then
  pnpm run build:sample >"$out/build.log" 2>&1 || { echo "t140-pc: the sample build failed"; exit 1; }
  node e2e/t140-video.mjs dist-sample "$out/video" >"$out/video.txt" 2>&1; video=$?
elif [ "${T140_ONLY:-}" != frames ]; then
  touch "$out/suite.txt" "$out/sample.txt" "$out/captures.txt"
  sh "$root/board/e2e/suite.sh" "$out"; suite=$?
  cd "$root/board" || exit 1
  pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
  pnpm run build:sample >"$out/build.log" 2>&1 || { echo "t140-pc: the sample build failed"; exit 1; }
  node e2e/sample-check.mjs "$out/sample" >"$out/sample.txt" 2>&1; sample=$?
  node e2e/t140-capture.mjs dist-sample "$out/captures" >"$out/captures.txt" 2>&1; captures=$?
  node e2e/t140-video.mjs dist-sample "$out/video" >"$out/video.txt" 2>&1; video=$?
  grep -hE '^FAIL|FAIL ' "$out/sample.txt" "$out/captures.txt"
  tail -6 "$out/suite.txt"
fi
cat "$out/frames.txt" "$out/video.txt"
echo "t140-pc: suite $suite, types $types, sample $sample, frames $frames, captures $captures, video $video"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$frames" -eq 0 ] && [ "$captures" -eq 0 ] && [ "$video" -eq 0 ]
