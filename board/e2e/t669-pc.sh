#!/bin/sh
# T669's round trip and before/after (t669-live.mjs) in one PC job (t654-pc.sh's shape):
#   HEAVY_ENV=T669_BEFORE T669_BEFORE=$(git rev-parse main) \
#     ringmaster heavy t669 --kind capture --on pc --out <out> sh board/e2e/t669-pc.sh <out>
# Builds this tree's page and main's (T669_BEFORE, unpacked into a scratch folder); runs this tree's t669-live.mjs on
# each, the real board server of the same tree (core/board/server.mjs) over a scratch project, into <out>.
set -u
out=${1:?usage: t669-pc.sh <out>}
before=${T669_BEFORE:?T669_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t669-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
trap 'rm -rf "$main"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t669-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t669-pc: main's build failed"; tail -20 "$out/build-main.log"; exit 1; }
node e2e/t669-live.mjs "$out" before "$main/board/dist" "$main" >"$out/before.txt" 2>&1; b=$?
node e2e/t669-live.mjs "$out" after "$root/board/dist" "$root" >"$out/after.txt" 2>&1; a=$?
cat "$out/before.txt" "$out/after.txt"
echo "t669-pc: before $b, after $a"
[ "$b" -eq 0 ] && [ "$a" -eq 0 ]
