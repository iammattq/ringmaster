#!/usr/bin/env bash
# A pool member's slot (T103): the loop its one window runs, for good. It waits for an assignment, runs the Claude
# command written there in this window, and when that Claude exits it shows "<project>-<name> · free" and waits again.
# Nothing here closes the window; closing it by hand ends the loop, and the next assignment opens a new one.
#
#   slot.sh <slots dir> <name> <full name> <project> [--pool]
#
#   <slots dir>/<name>.json        the assignment (core/slots.mjs assign, written by ringmaster team): the command, its
#                                  folder and environment, the conversation id, branch, brief and model. Claimed by
#                                  renaming it to <name>.run.json, so one assignment runs once.
#   <slots dir>/<name>.state.json  this loop: { loop, start, state: "free" | "running", since } (core/slots.mjs reads it)
#   <slots dir>/<name>.pid         the running task's Claude: "<pid> <start time>", written at launch by the shell the
#                                  command then execs in place of (the kills compare the start time, against pid reuse)
#   <slots dir>/<name>.log         one line per task: when it started and how it exited
#   <slots dir>/<name>.lock        held while the loop runs: a second loop for the same slot exits at once
#
# --pool: a pool member's slot. While free, it exits its loop when the pool is lowered below it (core/pool.mjs
# slot-keep), and the window's shell ends. A slot opened for a name outside the pool (SLOT=1) never does.
# Waits with inotifywait when it is installed, else polls every second. SLOT_CHECK_S (15) is how often, in seconds, a
# free pool slot checks the pool size (tests shorten it).
#
# The whole script is one function, read before it runs, so a harness update that rewrites this file can't change a
# loop that is already running. The loop calls the harness's scripts through $RINGMASTER_HARNESS/current/core each time
# (team.sh sets it in the window), never through the release folder it was started from: a sync removes old releases.
# When the scripts can't be found or the assignment can't be read, the assignment stays where it is with an error line,
# and is tried again once it changes or the harness is updated.
main() {
  set -uo pipefail
  local here slots name full project pool a run pidf statef logf rc checked=$SECONDS failed=""
  here="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
  # the harness's core now: its current release, else (a checkout run by hand, the tests) this script's own folder
  core() { local c="${RINGMASTER_HARNESS:-$HOME/.local/share/ringmaster}/current/core"; if [ -f "$c/slots.mjs" ]; then echo "$c"; else echo "$here"; fi; }
  slots="$1"; name="$2"; full="$3"; project="$4"; pool="${5:-}"
  a="$slots/$name.json"; run="$slots/$name.run.json"; pidf="$slots/$name.pid"; statef="$slots/$name.state.json"; logf="$slots/$name.log"
  mkdir -p "$slots"
  exec 9>"$slots/$name.lock"
  if ! flock -n 9; then echo "$full: another window already runs this slot; this one stops here."; return 0; fi
  # Ctrl-C reaches the running Claude; the loop itself carries on (a handler, not an ignore: Claude must not inherit it)
  trap ':' INT
  # this loop's start time, as core/proc.mjs gives it (the form slots.mjs compares against: /proc ticks, or ps's lstart)
  local start; start="$(node "$(core)/proc.mjs" start $$)"
  # the time in ms and as ISO 8601 with the zone's offset, the same as GNU date's +%s%3N and -Is, on BSD date and bash
  # 3.2 too (T269): EPOCHREALTIME is bash 5's, so node then
  now_ms() { if [ -n "${EPOCHREALTIME:-}" ]; then local t="${EPOCHREALTIME/[.,]/}"; echo "${t:0:${#t}-3}"; else node -e 'process.stdout.write(String(Date.now()))'; fi; }
  now_iso() { local d; d="$(date +%Y-%m-%dT%H:%M:%S%z)"; echo "${d%??}:${d:${#d}-2}"; }
  state() { printf '{"loop":%s,"start":"%s","state":"%s","since":%s}\n' "$$" "$start" "$1" "$(now_ms)" >"$statef.tmp" && mv -f "$statef.tmp" "$statef"; }
  title() { printf '\e]0;%s\a' "$1"; }
  free() { state free; title "$full · free"; printf '\n%s · free (since %s)\n' "$full" "$(date +%H:%M)"; }
  free
  while :; do
    # an assignment that failed waits until it (or the harness) changes
    local key=""; [ -f "$a" ] && key="$(stat -c %Y.%s "$a" 2>/dev/null || stat -f %m.%z "$a" 2>/dev/null)/$(readlink -f "$(core)")"
    if [ -f "$a" ] && [ "$key" != "$failed" ] && mv -f "$a" "$run" 2>/dev/null; then
      local sh
      if ! sh="$(node "$(core)/slots.mjs" shell "$run")"; then
        mv -f "$run" "$a" 2>/dev/null
        failed="$key"
        printf '%s error the assignment could not be read (core %s); it stays in %s\n' "$(now_iso)" "$(core)" "$a" >>"$logf"
        echo "$full: the assignment couldn't be read (core $(core)); it stays in $a and is tried again when it changes."
        free; continue
      fi
      failed=""
      state running
      printf '%s start %s\n' "$(now_iso)" "$(node -e 'try{process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).sid??"")}catch{}' "$run")" >>"$logf"
      (
        exec 9>&-  # the lock stays with the loop: nothing Claude starts may hold it
        for v in $(env | grep -o '^CLAUDE[A-Z_]*'); do unset "$v"; done
        eval "$sh"
        title "$full · $branch"
        # "<pid> <start time>": exec keeps both, so the file names this Claude, and only it, from its launch
        bash -c 'echo "$$ $(node "$1" start $$)" >"$0"; shift; exec "$@"' "$pidf" "$(core)/proc.mjs" "${cmd[@]}"
      )
      rc=$?
      rm -f "$pidf" "$run"
      printf '%s exit %s\n' "$(now_iso)" "$rc" >>"$logf"
      printf '\n[claude exited with %s]\n' "$rc"
      free
      continue
    fi
    if [ "$pool" = --pool ] && [ $((SECONDS - checked)) -ge "${SLOT_CHECK_S:-15}" ]; then
      checked=$SECONDS
      # exit 3 is "outside the pool"; anything else (a script missing mid-update) keeps the loop
      local k=0; RINGMASTER_PROJECT="$project" node "$(core)/pool.mjs" slot-keep "$name" >/dev/null 2>&1 || k=$?
      if [ "$k" = 3 ]; then
        echo "$full: the pool was lowered below $name: this slot closes its loop."
        rm -f "$statef"
        return 0
      fi
    fi
    if [ -n "$failed" ]; then
      sleep 1
    elif command -v inotifywait >/dev/null; then
      inotifywait -qq -t "${SLOT_CHECK_S:-15}" -e create -e moved_to -e close_write "$slots" >/dev/null 2>&1 || true
    else
      sleep 1
    fi
  done
}
main "$@"
exit
