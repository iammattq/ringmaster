#!/bin/sh
# T227's captures (a pinch, a pan and a double tap on every kind of image the phone opens; 402, light and dark, the
# Home Screen app and a Safari tab), before and after, in one PC job; with T227_SUITE=1 the suite and the typecheck too:
#   HEAVY_ENV="T227_BEFORE T227_SUITE" T227_BEFORE=$(git rev-parse main) T227_SUITE=1 \
#     ringmaster heavy t227 --kind capture --on pc --out <out> sh board/e2e/t227-pc.sh <out>
# T227_ONLY=before runs main's page alone (the reproduction). This tree's t227-capture.mjs runs against both builds.
set -u
out=${1:?usage: t227-pc.sh <out>}
before=${T227_BEFORE:?T227_BEFORE: the commit of main}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/captures"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
a=0 b=0 suite=0 types=0
git -C "$root" archive "$before" board core | tar -x -C "$tmp" || { echo "t227-pc: no commit $before here"; exit 1; }
if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build >"$out/build-main.log" 2>&1 ); then
  node e2e/t227-capture.mjs "$out/captures" "$tmp/board/dist" before >"$out/before.txt" 2>&1; b=$?
else b=1; echo "t227-pc: main's build failed"; tail -20 "$out/build-main.log"; fi
if [ "${T227_ONLY:-}" != before ]; then
  pnpm build >"$out/build.log" 2>&1 || { echo "t227-pc: the build failed"; tail -20 "$out/build.log"; exit 1; }
  node e2e/t227-capture.mjs "$out/captures" dist after >"$out/after.txt" 2>&1; a=$?
fi
if [ "${T227_SUITE:-}" = 1 ]; then
  pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
  sh "$root/board/e2e/suite.sh" "$out"; suite=$?; tail -6 "$out/suite.txt"
fi
cat "$out/before.txt"; [ -f "$out/after.txt" ] && cat "$out/after.txt"
echo "t227-pc: after $a, main's run $b (NOTE lines only), types $types, suite $suite"
[ "$a" -eq 0 ] && [ "$types" -eq 0 ] && [ "$suite" -eq 0 ]
