#!/bin/sh
# T126's timings, on the PC (browsers never run on the laptop):
#   ringmaster heavy t126-times --kind capture --on pc --out <out> sh board/e2e/t126-times.sh <out> [<base>]
# 1. test/harness*.test.ts with vitest's JSON reporter (per-test times) into <out>/harness.json;
# 2. sample-check.mjs as it is at <base> (a full commit hash; default none) and as it is here, one after the other,
#    each timed, into <out>/sample-base.txt and <out>/sample.txt.
set -u
out=${1:?usage: t126-times.sh <out> [<base>]}
base=${2:-}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm exec vitest run --maxWorkers="${TEST_WORKERS:-4}" test/harness --reporter=json --outputFile="$out/harness.json" >"$out/harness.txt" 2>&1
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >/dev/null || exit 1
timed() { s=$(date +%s); node "$1" "$2" >"$3" 2>&1; c=$?; echo "$(basename "$1"): $(($(date +%s) - s)) s, exit $c" | tee -a "$3"; }
if [ -n "$base" ]; then
  git show "$base:board/e2e/sample-check.mjs" >e2e/t126-base-check.mjs
  timed e2e/t126-base-check.mjs "$out/sample-base" "$out/sample-base.txt"
  rm -f e2e/t126-base-check.mjs
fi
timed e2e/sample-check.mjs "$out/sample" "$out/sample.txt"
