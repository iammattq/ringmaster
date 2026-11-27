#!/bin/sh
# T205's captures (the app icon at every size, before and after) in one PC job:
#   HEAVY_ENV=T205_BEFORE T205_BEFORE=$(git rev-parse main) \
#     ringmaster heavy t205 --kind capture --on pc --out <out> sh board/e2e/t205-pc.sh <out>
# Unpacks main's board/public (T205_BEFORE) into a scratch folder and runs t205-capture.mjs on it and this tree's
# board/public, into <out>/captures (the log in <out>/captures.txt). No build: the icons are static files.
set -u
out=${1:?usage: t205-pc.sh <out>}
before=${T205_BEFORE:?T205_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
main=$(mktemp -d)
trap 'rm -rf "$main"' EXIT
git -C "$root" archive "$before" board/public | tar -x -C "$main" || { echo "t205-pc: no commit $before here"; exit 1; }
node e2e/t205-capture.mjs "$main/board/public" "$root/board/public" "$out/captures" >"$out/captures.txt" 2>&1; c=$?
cat "$out/captures.txt"
echo "t205-pc: captures $c"
exit "$c"
