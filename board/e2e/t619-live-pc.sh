#!/bin/sh
# T619's live round trip, drawn on the PC (see t619-live.mjs):
#   ringmaster heavy t619live --kind capture --on pc --out <out> sh board/e2e/t619-live-pc.sh <out> <folder of pre.tgz and answer.json>
# Builds this tree's page, unpacks the snapshot from before the send and runs t619-live.mjs on it into <out>/live.
set -u
out=${1:?usage: t619-live-pc.sh <out> <folder of pre.tgz and answer.json>}
data=${2:?the snapshot folder}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
case "$data" in /*) ;; *) data="$root/$data" ;; esac
mkdir -p "$out/live"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build-live.log" 2>&1 || { echo "t619-live-pc: the build failed"; tail -20 "$out/build-live.log"; exit 1; }
tar -xzf "$data/pre.tgz" -C "$tmp" || exit 1
node e2e/t619-live.mjs "$out/live" dist "$tmp" "$data/answer.json"
