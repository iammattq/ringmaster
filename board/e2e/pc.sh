#!/bin/sh
# The board's browser checks and captures, in one job on the PC (browsers never run on the laptop):
#   ringmaster heavy wb2-e2e --kind capture --on pc --out private/tasks/reports/WB2 sh board/e2e/pc.sh private/tasks/reports/WB2
# Builds the page, starts the fixture server, runs interact.mjs (PASS/FAIL per check), then capture.mjs into <out>,
# and stops the server (a free port each run, so two runs at once don't collide); then empty-check.mjs and
# pair-check.mjs (T36), each with servers of its own. Exits non-zero if a check fails.
set -u
out=${1:-private/tasks/reports/WB2}
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root/board" || exit 1
pnpm install --frozen-lockfile --silent && pnpm build >/dev/null || exit 1
# each server takes a free port from the OS (two runs at once don't collide); `serve` leaves its PID in $server and
# its port in $port. The trap stops whichever server is live, on exit, INT or TERM.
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
  echo "fixture server on port $port"
}
stop() { [ -n "$server" ] && { kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; server=; }; }
trap 'stop; rm -f "$log"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
serve
node e2e/interact.mjs "http://localhost:$port/"
checks=$?
# a fresh server for the captures, so they show the sample project as it starts
stop
serve
node e2e/capture.mjs "http://localhost:$port/" "$root/$out"
captured=$?
kill "$server" 2>/dev/null; wait "$server" 2>/dev/null
node e2e/empty-check.mjs "$root/$out"
empty=$?
node e2e/pair-check.mjs "$root/$out"
paired=$?
node e2e/context-check.mjs "$root/$out"
contexted=$?
[ "$checks" -eq 0 ] && [ "$captured" -eq 0 ] && [ "$empty" -eq 0 ] && [ "$paired" -eq 0 ] && [ "$contexted" -eq 0 ]
