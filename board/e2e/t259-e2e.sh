#!/bin/sh
# T259 round 4: every e2e script the add menu touched (New task, New idea and New question left their buttons and
# dialogs for levain's FabMenu; e2e/add-menu.mjs drives it), run on this tree's builds in one job on the PC:
#   ringmaster heavy t259-e2e --kind capture --on pc --out <out> sh board/e2e/t259-e2e.sh <out> [<main commit>]
# With <main commit>, first the same on main (git archive; main's own scripts on main's builds) into <out>/main: the
# baseline, so a FAIL main has too is told from one the add menu brought.
# Builds dist, dist-sample and dist-demo; the fixture server (a fresh one each) for interact, t62, t173 and capture;
# the sample build for the rest (where a script wants a before build, this tree's again: these are the scripts' own
# checks, not a before/after). Each script's output into <out>/<name>.txt and its captures under <out>/<name>/;
# each exit code into <out>/summary.txt. Exits non-zero if any script did. ONLY=<name> (e.g. t62-check) runs that one.
set -u
out=${1:?usage: t259-e2e.sh <out> [<main commit>]}
root=$(cd "$(dirname "$0")/../.." && pwd)
case "$out" in /*) ;; *) out="$root/$out" ;; esac
mkdir -p "$out"
if [ -n "${2:-}" ]; then
  tmp=$(mktemp -d)
  git -C "$root" archive "$2" | tar -x -C "$tmp"
  cp "$0" "$tmp/board/e2e/t259-e2e.sh"
  sh "$tmp/board/e2e/t259-e2e.sh" "$out/main" >"$out/main.txt" 2>&1
  rm -rf "$tmp"
fi
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent || exit 1
for b in build build:sample build:demo; do pnpm run "$b" >"$out/$(echo "$b" | tr : -).log" 2>&1 || { echo "t259-e2e: pnpm $b failed"; tail -20 "$out/$(echo "$b" | tr : -).log"; exit 1; }; done
log=$(mktemp)
server=
serve() {
  : >"$log"
  node e2e/fixture-server.mjs >"$log" 2>&1 &
  server=$!
  port=
  i=0
  while [ -z "$port" ] && [ "$i" -lt 100 ]; do
    port=$(sed -n '1s|.*localhost:\([0-9][0-9]*\).*|\1|p' "$log")
    [ -n "$port" ] || { sleep 0.1; i=$((i + 1)); }
  done
  [ -n "$port" ] || { echo "fixture server didn't start:"; cat "$log"; exit 1; }
}
stop() { [ -n "$server" ] && { kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; server=; }; }
trap 'stop; rm -f "$log"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
: >"$out/summary.txt"
failed=0
run() { # run <name> <command...>: its output into <name>.txt, its exit code into the summary
  name=$1; shift
  [ -z "${ONLY:-}" ] || [ "$name" = "$ONLY" ] || return 0
  "$@" >"$out/$name.txt" 2>&1; code=$?
  echo "$name: exit $code ($(grep -c '^PASS' "$out/$name.txt") PASS, $(grep -c '^FAIL' "$out/$name.txt") FAIL)" >>"$out/summary.txt"
  [ "$code" -eq 0 ] || failed=1
}
# a fresh fixture server for each, so each starts on the sample project as it starts
stop; serve; run interact node e2e/interact.mjs "http://localhost:$port/"
stop; serve; run t62-check node e2e/t62-check.mjs "http://localhost:$port/" "$out/t62"
stop; serve; run t173-check node e2e/t173-check.mjs "http://localhost:$port/" "$out/t173"
stop; serve; run capture node e2e/capture.mjs "http://localhost:$port/" "$out/capture"
stop
run sample-check node e2e/sample-check.mjs "$out/sample"
run demo-check node e2e/demo-check.mjs "$out/demo"
run questions-check node e2e/questions-check.mjs dist-sample "$out/questions"
run t157-forms node e2e/t157-forms.mjs dist-sample "$out/t157" after
run t60-check node e2e/t60-check.mjs "$out/t60" dist-sample dist-sample
run t80-check node e2e/t80-check.mjs "$out/t80"
run t93-check node e2e/t93-check.mjs "$out/t93" dist-sample
run t109-check node e2e/t109-check.mjs "$out/t109" dist-sample
run t151-compare node e2e/t151-compare.mjs dist-sample dist-sample "$out/t151"
cat "$out/summary.txt"
grep -h '^FAIL' "$out"/*.txt | head -60
exit $failed
