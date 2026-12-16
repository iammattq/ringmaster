#!/bin/sh
# T680's round trip and before/after (t680-live.mjs) in one PC job (t654-pc.sh's shape):
#   HEAVY_ENV=T680_BEFORE T680_BEFORE=$(git rev-parse feature/t669-chat-long-paste) \
#     ringmaster heavy t680 --kind capture --on pc --out <out> sh board/e2e/t680-pc.sh <out>
# Builds this tree's page and the base's (T680_BEFORE, unpacked into a scratch folder); runs this tree's t680-live.mjs on
# each, the real board server of the same tree (core/board/server.mjs) over a scratch project, into <out>.
set -u
out=${1:?usage: t680-pc.sh <out>}
before=${T680_BEFORE:?T680_BEFORE: the base commit (T669 head)}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm build >"$out/build.log" 2>&1 || { echo "t680-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
main=$(mktemp -d)
trap 'rm -rf "$main"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$root" archive "$before" | tar -x -C "$main" || { echo "t680-pc: no commit $before here"; exit 1; }
(cd "$main/board" && pnpm install --frozen-lockfile --silent && pnpm build) >"$out/build-main.log" 2>&1 || { echo "t680-pc: the base's build failed"; tail -20 "$out/build-main.log"; exit 1; }
node e2e/t680-live.mjs "$out" before "$main/board/dist" "$main" >"$out/before.txt" 2>&1; b=$?
node e2e/t680-live.mjs "$out" after "$root/board/dist" "$root" >"$out/after.txt" 2>&1; a=$?
cat "$out/before.txt" "$out/after.txt"
echo "t680-pc: before $b, after $a"
[ "$b" -eq 0 ] && [ "$a" -eq 0 ]
