#!/bin/sh
# T209's frame strip of a head popover's close, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t209 --kind capture --on pc --out <out> sh board/e2e/t209-pc.sh <out>
# Chromium and WebKit (iPhone emulation), 402 and 1440, dark and light, shadow on and off: frames and traces in <out>.
set -u
out=${1:?usage: t209-pc.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
cd "$root/board" || exit 1
mkdir -p "$out"
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >/dev/null || exit 1
node e2e/t209-check.mjs "$out"
