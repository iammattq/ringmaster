#!/bin/sh
# T147's checks and captures, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy t147 --kind capture --on pc --out <out> sh board/e2e/t147-pc.sh <out> <before commit>
# <before commit>: main before T147 (5cdc65b). The suite (suite.sh) into <out>/suite.txt; the board typecheck into
# <out>/types.txt; sample-check.mjs on this branch's sample build into <out>/sample. Then two sample builds from git
# copies, <before commit> (git archive) and this working tree, each with the fixture patched to hold the same cards (T6 after B2 and B3 with a
# long reason, like T145's card; T8 an old hold; T9 after B2 alone, all merged), and t147-capture.mjs into <out>/captures.
# Each step runs regardless; exits non-zero if any failed. T147_ONLY=1: the captures alone.
set -u
out=${1:?usage: t147-pc.sh <out> <before commit>}
base=${2:?usage: t147-pc.sh <out> <before commit>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
suite=0 types=0 sample=0
touch "$out/suite.txt" "$out/sample.txt"
[ -z "${T147_ONLY:-}" ] && { sh "$root/board/e2e/suite.sh" "$out"; suite=$?; }
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
if [ -z "${T147_ONLY:-}" ]; then
  pnpm exec tsc --noEmit -p . >"$out/types.txt" 2>&1; types=$?
  pnpm run build:sample >"$out/sample-build.log" 2>&1 && node e2e/sample-check.mjs "$out/sample" >"$out/sample.txt" 2>&1; sample=$?
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# one build per commit; the board imports core/types.d.ts: both folders. The same holds patched into each fixture.
# The after build is the working tree as synced to the PC (its HEAD need not be this branch's), less its installs and builds.
build() { # <commit, or "tree"> <dir>
  mkdir -p "$2" || return 1
  if [ "$1" = tree ]; then (cd "$root" && tar --exclude=node_modules --exclude='dist*' -cf - board core) | tar -x -C "$2" || return 1
  else git -C "$root" archive "$1" board core | tar -x -C "$2" || return 1; fi
  node -e '
    const fs = require("fs"), f = process.argv[1], s = JSON.parse(fs.readFileSync(f, "utf8")), at = "2026-01-15T15:00:00.000Z";
    const holds = {
      T6: { reason: "after B2 and B3: all three change the search page (small fix: the results header in search.tsx draws the old empty state; the list keeps its paging)", at, after: ["B2", "B3"] },
      T8: { reason: "waiting on the designer'"'"'s copy for the empty state", at },
      T9: { reason: "after B2, same list", at, after: ["B2"] },
    };
    s.next = s.next.map(t => { const { hold, ...rest } = t; return holds[t.id] ? { ...rest, hold: holds[t.id] } : rest; });
    fs.writeFileSync(f, JSON.stringify(s, null, 2));
  ' "$2/board/e2e/fixture/state.json" || return 1
  ( cd "$2/board" && pnpm install --frozen-lockfile --silent && pnpm run build:sample )
}
build "$base" "$tmp/before" >"$out/before-build.log" 2>&1; bb=$?
build tree "$tmp/after" >"$out/after-build.log" 2>&1; ab=$?
captures=1
if [ "$bb" -eq 0 ] && [ "$ab" -eq 0 ]; then
  node e2e/t147-capture.mjs "$tmp/before/board/dist-sample" "$tmp/after/board/dist-sample" "$out/captures" >"$out/captures.txt" 2>&1; captures=$?
fi

grep -hE '^FAIL|FAIL ' "$out/sample.txt" "$out/captures.txt" 2>/dev/null
tail -6 "$out/suite.txt"
echo "t147-pc: suite $suite, types $types, sample $sample, before built $bb, after built $ab, captures $captures"
[ "$suite" -eq 0 ] && [ "$types" -eq 0 ] && [ "$sample" -eq 0 ] && [ "$captures" -eq 0 ]
