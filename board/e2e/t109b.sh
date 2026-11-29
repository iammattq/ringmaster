#!/bin/sh
# T109b's PC job: t109.sh (the whole suite, typecheck, t109-check, sample-check, pc.sh, the preview), then
# t109b-check.mjs on the same sample build (Queued's cards and dialog head take the list icon) into <out>/t109b:
#   ringmaster heavy t109b --kind capture --on pc --out <out> sh board/e2e/t109b.sh <out> <before commit>
set -u
# T109B_ONLY=1 (through HEAVY_ENV) skips t109.sh: the sample build and t109b-check alone
out=${1:?usage: t109b.sh <out> <before commit>}
base=${2:?usage: t109b.sh <out> <before commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
# T109B_ONLY=1: the sample build and t109b-check alone (t109.sh already green on this code)
if [ "${T109B_ONLY:-}" = 1 ]; then
  t109=0
  cd "$root/board" || exit 1
  pnpm install --frozen-lockfile --silent && pnpm build:sample >"$out/build.log" 2>&1 || { tail -n 30 "$out/build.log"; exit 1; }
else
  sh "$root/board/e2e/t109.sh" "$out" "$base"; t109=$?
  cd "$root/board" || exit 1
fi
echo "== t109b-check"
node e2e/t109b-check.mjs "$out/t109b" dist-sample; t109b=$?
echo "t109b: t109.sh=$t109 t109b-check=$t109b"
[ "$t109" -eq 0 ] && [ "$t109b" -eq 0 ]
