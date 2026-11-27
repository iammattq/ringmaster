#!/bin/sh
# T158b's captures (levain v0.10.1, the strip at rest), before and after in one job on the PC:
#   ringmaster heavy t158b --kind capture --on pc --out <out> sh board/e2e/t158b-pc.sh <out> [suite]
# after = this tree's sample build; before = the same tree with levain back at v0.10.0 (d3db0ac: package.json and the
# lockfile's pins and versions, nothing else), built in a copy beside this tree's core/. Into <out>:
#   board/   t157-forms.mjs's screens (the whole board, its popovers, Add idea, Releases at 1440 and 402, dark and light),
#            before-* and after-*, and t157-forms-compare.mjs's compare.txt and diff-*.png
#   strip/   t157-capture.mjs (swipe, flick, pill, the space under a short column) and t158b-strip.mjs (part scrolls,
#            with and without snap, the finger left mid-way), before-* and after-*, results-<tag>-<script>.txt
# With `suite`, also the board typecheck (<out>/types.txt) and the suite (suite.sh, <out>/suite.txt).
# Exits non-zero if a build, the after probes, the compare, the typecheck or the suite failed (before's probes may fail).
set -u
out=${1:?usage: t158b-pc.sh <out> [suite]}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out/board" "$out/strip"
NEW=8329841ba9d5085ea4bde011119e691386007c1b OLD=d3db0ac68b5f7097ebd12c3b9de33686947ad476

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/board"
ln -s "$root/core" "$tmp/core"
(cd "$root/board" && tar --exclude=./node_modules --exclude='./dist*' -cf - .) | tar -xf - -C "$tmp/board"
sed -i "s/$NEW/$OLD/g" "$tmp/board/package.json"
sed -i "s/$NEW/$OLD/g; s/\b0\.10\.1\$/0.10.0/" "$tmp/board/pnpm-lock.yaml"

for tag in before after; do
  dir="$root/board"; [ "$tag" = before ] && dir="$tmp/board"
  (cd "$dir" && pnpm install --frozen-lockfile --silent && pnpm run build:sample) >"$out/build-$tag.log" 2>&1 \
    || { echo "t158b-pc: the $tag build failed"; tail -20 "$out/build-$tag.log"; exit 1; }
  echo "t158b-pc: $tag levain $(cd "$dir" && node -p "require('./node_modules/@levain/ui-react/package.json').version")"
  (cd "$root/board" && node e2e/t157-forms.mjs "$dir/dist-sample" "$out/board" "$tag") >"$out/board/forms-$tag.txt" 2>&1
  eval "forms_$tag=$?"
  for s in t157-capture t158b-strip; do
    (cd "$root/board" && node "e2e/$s.mjs" "$dir/dist-sample" "$out/strip" "$tag") >/dev/null 2>&1
    eval "${s%%-*}_$tag=$?"
    mv "$out/strip/results.txt" "$out/strip/results-$tag-$s.txt"
    echo "== $tag $s"; cat "$out/strip/results-$tag-$s.txt"
  done
done
(cd "$root/board" && node e2e/t157-forms-compare.mjs "$out/board"); cmp=$?

types=0 suite=0
if [ "${2:-}" = suite ]; then
  (cd "$root/board" && pnpm exec tsc --noEmit -p .) >"$out/types.txt" 2>&1; types=$?
  sh "$root/board/e2e/suite.sh" "$out"; suite=$?
  tail -6 "$out/suite.txt"
fi
echo "t158b-pc: forms $forms_before/$forms_after, t157 $t157_before/$t157_after, t158b $t158b_before/$t158b_after, compare $cmp, types $types, suite $suite"
[ "$forms_after" -eq 0 ] && [ "$t157_after" -eq 0 ] && [ "$t158b_after" -eq 0 ] && [ "$cmp" -eq 0 ] && [ "$types" -eq 0 ] && [ "$suite" -eq 0 ]
