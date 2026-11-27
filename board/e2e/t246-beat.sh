#!/bin/sh
# T246 round 2: the track's beat (t246-beat.mjs) and what the PC has for the render.
out=${1:?usage: t246-beat.sh <out>}; mkdir -p "$out"; cd "$(dirname "$0")/.." || exit 1
ls -la e2e/t246/music.wav || exit 1
node e2e/t246-beat.mjs e2e/t246/music.wav "$out/beat.json"
command -v ffmpeg && ffmpeg -hide_banner -version | head -1 || echo "no ffmpeg"
