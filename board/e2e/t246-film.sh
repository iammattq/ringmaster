#!/bin/sh
# T246 rounds 2 and 3: the film's storyboard, style frames, snap test and rough cut (t246-film.mjs), in one job on the PC:
#   ringmaster heavy t246-r2 --kind capture --on pc --out <out> sh board/e2e/t246-film.sh <out> [all|test|boards|style|film]
# Needs the track at board/e2e/t246/music.wav (untracked; the snapshot carries it) and ffmpeg.
set -u
out=${1:?usage: t246-film.sh <out> [all|test|boards|style|film]}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
command -v ffmpeg >/dev/null || { echo "t246-film: no ffmpeg"; exit 1; }
pnpm install --frozen-lockfile --silent || exit 1
node e2e/t246-film.mjs "$out" "${2:-all}"; code=$?
echo "t246-film: $code"
exit $code
