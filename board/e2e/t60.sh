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
# After preflight and sample build, each check runs regardless; exits non-zero if any failed.
set -u
out=${1:?usage: t60.sh <out> <main tar or commit>}
main=${2:?usage: t60.sh <out> <main tar or commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root/board" || exit 1
baseline_error() {
  echo "t60.sh: $1" >&2
  echo "From the repository root, run: mkdir -p cap && git archive -o cap/main.tar main board core" >&2
  echo "Then pass cap/main.tar as the baseline." >&2
  exit 1
}

# Prepare both imports before spending time on installs or browser checks.
work=$(mktemp -d) || exit 1
trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
case $main in /*) archive=$main ;; *) archive=$root/$main ;; esac
if [ -f "$archive" ]; then
  [ -r "$archive" ] || baseline_error "cannot read archive $main"
else
  commit=$(git -C "$root" rev-parse --verify --quiet --end-of-options "$main^{commit}") ||
    baseline_error "no commit $main here and no archive file at $archive"
  # Check git's own exit status even if tar could unpack a partial stream.
  archive=$work/main.tar
  git -C "$root" archive -o "$archive" "$commit" board core ||
    baseline_error "cannot archive board/ and core/ from $main"
fi
tar -x -C "$work" -f "$archive" || baseline_error "cannot extract archive $main"
for dir in board core; do
  [ -d "$work/$dir" ] && [ ! -L "$work/$dir" ] || baseline_error "$main lacks a $dir/ directory"
done

mkdir -p "$root/$out"
pnpm install --frozen-lockfile --silent || exit 1
pnpm run build:sample >/dev/null || exit 1
node e2e/sample-check.mjs "$root/$out/sample"; sample=$?

ln -s "$root/board/node_modules" "$work/board/node_modules"
( cd "$work/board" && npx vite build --mode sample --base ./ --outDir dist-sample >"$root/$out/main-build.log" 2>&1 ); built=$?
if [ "$built" -eq 0 ]; then node e2e/t60-check.mjs "$root/$out/t60" dist-sample "$work/board/dist-sample"; t60=$?; else t60=1; fi

sh e2e/pc.sh "$out/pc"; pc=$?

pnpm exec vite build --mode sample --base ./ --outDir dist-preview >/dev/null; preview=$?
rm -rf "$root/$out/preview"
if [ "$preview" -eq 0 ]; then cp -r dist-preview "$root/$out/preview"; fi

echo "t60: sample $sample, main built $built, t60-check $t60, pc.sh $pc, preview $preview"
[ "$sample" -eq 0 ] && [ "$built" -eq 0 ] && [ "$t60" -eq 0 ] && [ "$pc" -eq 0 ] && [ "$preview" -eq 0 ]
