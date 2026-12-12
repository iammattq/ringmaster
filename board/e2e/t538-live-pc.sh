#!/bin/sh
# T538 step 13's live frames on the PC, from the snapshot tars of the live round trip (see t538-live.mjs):
#   ringmaster heavy t538live --kind capture --on pc --out <out> sh board/e2e/t538-live-pc.sh <out> <folder of a.tar b.tar c.tar> <name> <id> <card>
# Builds this tree's page, unpacks each snapshot (project/.ringmaster, project/private, state/, machine.json) in a temp
# folder, and runs t538-live.mjs on it into <out>/live.
set -u
out=${1:?usage: t538-live-pc.sh <out> <folder of a.tar b.tar c.tar> <name> <id> <card>}
tars=${2:?the snapshots folder}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
case "$tars" in /*) ;; *) tars="$root/$tars" ;; esac
mkdir -p "$out/live"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build-live.log" 2>&1 || { echo "t538-live-pc: the build failed"; tail -20 "$out/build-live.log"; exit 1; }
rc=0
for phase in a b c; do
  mkdir -p "$tmp/$phase"
  tar -xf "$tars/$phase.tar" -C "$tmp/$phase" || exit 1
  node e2e/t538-live.mjs "$out/live" dist "$tmp/$phase" "$phase" "$3" "$4" "$5" >"$out/live-$phase.txt" 2>&1 || rc=1
  cat "$out/live-$phase.txt"
done
exit $rc
