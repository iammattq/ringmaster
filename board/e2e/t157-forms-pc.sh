#!/bin/sh
# T157's form-input captures (levain v0.10.0's convention), in one job on the PC:
#   ringmaster heavy t157-forms --kind capture --on pc --out <out> sh board/e2e/t157-forms-pc.sh <out> <before|after>
# This tree's sample build, then t157-forms.mjs into <out> as <tag>-*. With `after` and the before files in <out> (a
# before job's, copied in), t157-forms-compare.mjs writes <out>/compare.txt and diff-*.png.
set -u
out=${1:?usage: t157-forms-pc.sh <out> <before|after>}
tag=${2:?usage: t157-forms-pc.sh <out> <before|after>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >"$out/build-$tag.log" 2>&1 || { echo "t157-forms-pc: the sample build failed"; tail -20 "$out/build-$tag.log"; exit 1; }
node e2e/t157-forms.mjs dist-sample "$out" "$tag"; forms=$?
cmp=0
if [ "$tag" = after ] && [ -f "$out/before-controls.json" ]; then node e2e/t157-forms-compare.mjs "$out"; cmp=$?; fi
echo "t157-forms-pc: forms $forms, compare $cmp"
[ "$forms" -eq 0 ] && [ "$cmp" -eq 0 ]
