#!/bin/sh
# T508 step 5's live frames on the PC, from a snapshot tar of the live round trip (see t508-live.mjs):
#   ringmaster heavy t508live --kind capture --on pc --out <out> sh board/e2e/t508-live-pc.sh <out> <snapshot tar> <draft|saving|saved> <name> <id> <slug> <words>
# Builds this tree's page, unpacks the snapshot (project/.ringmaster, project/private, state/, machine.json) in a temp
# folder, and runs t508-live.mjs into <out>/live.
set -u
out=${1:?usage: t508-live-pc.sh <out> <snapshot tar> <draft|saving|saved> <name> <id> <slug> <words>}
tarf=${2:?snapshot tar}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
case "$tarf" in /*) ;; *) tarf="$root/$tarf" ;; esac
mkdir -p "$out/live"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build-live.log" 2>&1 || { echo "t508-live-pc: the build failed"; tail -20 "$out/build-live.log"; exit 1; }
tar -xf "$tarf" -C "$tmp" || exit 1
node e2e/t508-live.mjs "$out/live" dist "$tmp" "$3" "$4" "$5" "$6" "$7" >"$out/live-$4-$3.txt" 2>&1; r=$?
cat "$out/live-$4-$3.txt"
exit $r
