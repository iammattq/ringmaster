#!/bin/sh
# T643's live round trip, drawn on the PC (t643-live.mjs): this tree's page built, the pre-send snapshot (a tar of
# project/.ringmaster, project/private, state/, machine.json) unpacked in a temp folder, the replay run on it into <out>.
#   ringmaster heavy t643live --kind capture --on pc --out <out> sh board/e2e/t643-live-pc.sh <out> <pre.tar> <answer.json>
set -u
out=${1:?usage: t643-live-pc.sh <out> <pre.tar> <answer.json>}
tarf=${2:?the pre-send snapshot tar}
answer=${3:?the answer json}
root=$(cd "$(dirname "$0")/../.." && pwd)
for v in out tarf answer; do eval "x=\$$v"; case "$x" in /*) ;; *) eval "$v=\"$root/$x\"" ;; esac; done
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
tar -xf "$tarf" -C "$tmp" || exit 1
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build-live.log" 2>&1 || { echo "t643-live-pc: the build failed"; tail -20 "$out/build-live.log"; exit 1; }
node e2e/t643-live.mjs "$out/live" dist "$tmp" "$answer"
