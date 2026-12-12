#!/bin/sh
# T60's checks, captures and preview, in one job on the PC (browsers never run on the laptop):
#   git archive -o cap/main.tar main board core
#   ringmaster heavy t60 --kind capture --on pc --out <out> sh board/e2e/t60.sh <out> cap/main.tar
# (T611: main as a tar made on the laptop: heavy's slot checkout fetches only the job's snapshot, so main's commit is there
# only when an earlier job happened to bring it; the tar rides in the snapshot with the untracked files. A commit sha
# that is there still works.)
# 1. sample-check.mjs on this branch into <out>/sample;
# 2. t60-check.mjs (every text box's computed size at 402 touch and 1440) against main (built from <main>, the tar or a
#    commit's git archive) into <out>/t60;
# 3. pc.sh (interact + capture) into <out>/pc;
# 4. the sample preview built with relative paths into <out>/preview, for the previews folder.
# Each step runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t60.sh <out> <main tar or commit>}
main=${2:?usage: t60.sh <out> <main tar or commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root/board" || exit 1
mkdir -p "$root/$out"
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >/dev/null || exit 1
node e2e/sample-check.mjs "$root/$out/sample"; sample=$?

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# the board imports core/types.d.ts: both folders
case $main in /*) tar=$main ;; *) tar=$root/$main ;; esac
if [ -f "$tar" ]; then tar -x -C "$work" -f "$tar" && [ -d "$work/board" ] && [ -d "$work/core" ] || { echo "t60.sh: $main isn't a tar of board and core"; exit 1; }
else
  git -C "$root" rev-parse --verify --quiet "$main^{commit}" >/dev/null || { echo "t60.sh: no commit $main here (pass main as a tar: git archive -o cap/main.tar main board core)"; exit 1; }
  git -C "$root" archive "$main" board core | tar -x -C "$work" || exit 1
fi
ln -s "$root/board/node_modules" "$work/board/node_modules"
( cd "$work/board" && npx vite build --mode sample --base ./ --outDir dist-sample >"$root/$out/main-build.log" 2>&1 ); built=$?
if [ "$built" -eq 0 ]; then node e2e/t60-check.mjs "$root/$out/t60" dist-sample "$work/board/dist-sample"; t60=$?; else t60=1; fi

sh e2e/pc.sh "$out/pc"; pc=$?

pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$root/$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$root/$out/preview"; fi

echo "t60: sample $sample, main built $built, t60-check $t60, pc.sh $pc, preview $preview"
[ "$sample" -eq 0 ] && [ "$built" -eq 0 ] && [ "$t60" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$preview" -eq 0 ]
