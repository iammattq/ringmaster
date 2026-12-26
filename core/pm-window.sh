#!/bin/sh
# What a PM window runs, opened by the board's Start the PM (T954), Restart anyway or the watchdog's restart (T967,
# core/pm-restart.mjs):
#   pm-window.sh <state folder> <the start's `at`> <command> [args…]
# It records its process in <state>/pm-start.json, then becomes the command (exec keeps the pid), so the board knows this
# window is still open on any terminal and refuses a second start. A window that comes up after its start ended (given up,
# and another may have been pressed since; or a PM started by hand is up) runs nothing, nor does one that can't be recorded.
here="$(cd "$(dirname "$0")" && pwd)" state="$1" at="$2"
shift 2
node --input-type=module -e '
  const [here, state, at, pid] = process.argv.slice(1);
  const [{ pmFile, readRestart }, { readJson, writeState }, { proc }] = await Promise.all(["pm-restart", "queue-lib", "proc"].map(f => import(`${here}/${f}.mjs`)));
  const r = readRestart(state);
  if (r?.at !== at || r.step !== "opening") process.exit(3);
  const pm = readJson(pmFile(state), null);
  if (pm?.pid && pm.start && proc.alive(pm.pid, pm.start)) process.exit(3);
  const start = proc.start(Number(pid));
  if (!start) process.exit(4);
  writeState(state, "pm-start.json", { pid: Number(pid), start });
' "$here" "$state" "$at" "$$"
case $? in
  0) ;;
  3) echo "The board gave up on this window: it came up too late, or a PM is already open. The board says which." >&2; sleep 10; exit 1 ;;
  *) echo "The board can't keep track of this window, so the PM wasn't started in it: run ringmaster pm here." >&2; sleep 10; exit 1 ;;
esac
exec "$@"
