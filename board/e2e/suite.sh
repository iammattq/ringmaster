#!/bin/sh
# The harness suite (vitest), the shared step of a task's PC job (T126): a t##-pc.sh calls this instead of running
# vitest itself:
#   sh "$root/board/e2e/suite.sh" "$out"; suite=$?
# Output into <out>/suite.txt (an absolute <out>, or relative to the repo root). Workers: TEST_WORKERS (ringmaster heavy
# sets it from the PC's info file for a suite job), 4 when unset. A t##-pc.sh runs as a capture (T336), where heavy sets
# none, so its vitest step runs with 4 workers: about a capture slot's share of the PC. Exits with vitest's code.
set -u
out=${1:?usage: suite.sh <out>}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
cd "$root" || exit 1
pnpm install --frozen-lockfile --silent >"$out/suite.txt" 2>&1 || { cat "$out/suite.txt"; exit 1; }
pnpm exec vitest run --maxWorkers="${TEST_WORKERS:-4}" >>"$out/suite.txt" 2>&1
