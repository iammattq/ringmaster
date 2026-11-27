#!/bin/sh
# T54's checks and captures, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t54 --kind capture --on pc --out <out> sh board/e2e/t54-pc.sh <out> <main commit>
# 1. the whole suite (pnpm test at the repo root) into <out>/suite.log;
# 2. pc.sh (interact, captures, empty-check, pair-check) into <out>/pc;
# 3. pair-check on this branch in dark and light (MODE) into <out>/t54-<mode>: the stack, its motion frames, Reduce
#    Motion, desktop and 402 px;
# 4. main's pair-check (T46's one pair dialog), main built from <main commit> by git archive, the same two modes, into
#    <out>/main-<mode>, for the side by side;
# 5. sample.sh (sample-check and the preview) into <out>/sample and <out>/preview;
# 6. amber-check (D-amber: every amber still the board's own after the levain repin) on this branch's sample build
#    against main's, into <out>/amber.
# Each step runs regardless; exits non-zero if any of this branch's failed.
# T54_ONLY=pair: only the page build and step 3, for a recheck after a rebase. T54_ONLY=amber: only step 6.
set -u
out=${1:?usage: t54-pc.sh <out> <main commit>}
base=${2:?usage: t54-pc.sh <out> <main commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$root/$out"
only=${T54_ONLY:-}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# main's tree, with its own install (its own levain pin): the board imports core/types.d.ts, so both folders
main_tree() { git -C "$root" archive "$base" board core | tar -x -C "$tmp" && (cd "$tmp/board" && pnpm install --frozen-lockfile --silent); }
amber() {
  (cd "$root/board" && pnpm build:sample >/dev/null) || return 1
  (cd "$tmp/board" && pnpm build:sample >"$root/$out/main-sample-build.log" 2>&1) || return 1
  node "$root/board/e2e/amber-check.mjs" "$root/$out/amber" "$root/board/dist-sample" "$tmp/board/dist-sample"
}

if [ "$only" = pair ]; then
  cd "$root/board" && pnpm install --frozen-lockfile --silent && pnpm build >/dev/null || exit 1
  r=0; for m in dark light; do MODE=$m node e2e/pair-check.mjs "$root/$out/t54-$m" || r=1; done; exit "$r"
fi
if [ "$only" = amber ]; then
  (cd "$root/board" && pnpm install --frozen-lockfile --silent) && main_tree || exit 1
  amber; exit $?
fi

cd "$root" && pnpm install --frozen-lockfile --silent && pnpm test >"$root/$out/suite.log" 2>&1; suite=$?
tail -6 "$root/$out/suite.log"

cd "$root/board" || exit 1
sh e2e/pc.sh "$out/pc"; pc=$?
modes=0
for m in dark light; do MODE=$m node e2e/pair-check.mjs "$root/$out/t54-$m" || modes=1; done

# main's pair-check already takes MODE and 402 px
main_tree && ( cd "$tmp/board" && pnpm build >"$root/$out/main-build.log" 2>&1 \
  && for m in dark light; do MODE=$m node e2e/pair-check.mjs "$root/$out/main-$m" >/dev/null; done )

sh e2e/sample.sh "$out"; sample=$?
amber; ambers=$?

echo "t54-pc: suite $suite, pc.sh $pc, pair-check modes $modes, sample $sample, amber $ambers"
[ "$suite" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$modes" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$ambers" -eq 0 ]
