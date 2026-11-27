#!/bin/sh
# T212's frame strips of the phone strip's slide (empty Queued ↔ In progress), in one job on the PC:
#   ringmaster heavy t212 --kind capture --on pc --out <out> sh board/e2e/t212-pc.sh <out> [<main commit>] [suite]
# after = this tree's build (t212-check.mjs into <out>/after); with <main commit>, before = that commit's board built from
# git archive, the same script and fixture server (into <out>/before; expected to fail: the blank reproduced).
# With `suite`, also the board typecheck (<out>/types.txt) and the whole suite (suite.sh, <out>/suite.txt).
# Exits non-zero if a build, the after check, the typecheck or the suite failed.
set -u
out=${1:?usage: t212-pc.sh <out> [<main commit>] [suite]}
base=${2:-}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent && pnpm build >"$out/build-after.log" 2>&1 || { echo "t212-pc: the build failed"; tail -20 "$out/build-after.log"; exit 1; }

before=-
if [ -n "$base" ] && [ "$base" != suite ]; then
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  git -C "$root" archive "$base" board core | tar -x -C "$tmp"
  if ( cd "$tmp/board" && pnpm install --frozen-lockfile --silent && pnpm build ) >"$out/build-before.log" 2>&1; then
    FIXTURE_DIST="$tmp/board/dist" node e2e/t212-check.mjs "$out/before" before; before=$?
  else echo "t212-pc: main's build failed"; tail -20 "$out/build-before.log"; exit 1; fi
fi
node e2e/t212-check.mjs "$out/after" after; after=$?

types=0 suite=0
case " $* " in *" suite "*)
  pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
  sh "$root/board/e2e/suite.sh" "$out"; suite=$?
  tail -6 "$out/suite.txt" ;;
esac
echo "t212-pc: before $before (expected 1), after $after, types $types, suite $suite"
[ "$after" -eq 0 ] && [ "$types" -eq 0 ] && [ "$suite" -eq 0 ]
