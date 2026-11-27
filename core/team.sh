#!/usr/bin/env bash
# Opens a team member as a visible, interactive Claude Code session in its own terminal window, working in its own git
# worktree of the project.
#
#   ringmaster team <name> <branch> <brief> [<brief>…]
#   ringmaster team auto <branch> <brief> [<brief>…]   the same, for the lowest free pool member (eng1…eng<pool>; core/pool.mjs)
#   ringmaster team <name|auto> <branch> <brief> --base <other-branch>   a stacked card (T125, D-T130): the new branch
#                                          is made from <other-branch> (its blocker's, done but not merged), not main
#   ringmaster team pick                    which pool member is free (or why none is)
#   ringmaster team prune [--dry]           remove team worktrees outside the pool that are merged and clean
#
#   name     the member's name (eng1, balance…); its Claude session is named <project>-<name> (ringmaster-eng1), what the
#            PM messages. The board, the registry and the commands keep the short name. Its role file comes from the config's `roles` (by name, else
#            "*", else the playbook's MEMBER.md)
#   branch   the branch to work on; created from main if it doesn't exist (from --base's branch with it: the base is
#            kept in git config as branch.<branch>.ringmasterBase, which `merge` and the rebase notices read; an existing
#            branch takes --base only when it already holds the base)
#   brief    the task's brief, a path in the project (e.g. .ringmaster/tasks/B1-readable-economy.md)
#
# Tiers (T104, core/tiers.mjs): the card's tier comes from taken.json (`ringmaster next take <n> --tier …`). An S card
# (small fix) needs no brief template: a paragraph or a short file saying what, where, `Done =` and `Touches:` (a
# paragraph is kept as tasks/<ID>-small.md); its member opens on Sonnet unless MODEL says otherwise, with the small-fix
# prompt (touched tests, typecheck, a short report). Up to 4 S cards that touch the same files go to one member as a
# batch: one branch, the briefs one after another (`team <name> fix/t110-t111 <brief> <brief>`), a commit per fix.
#
# Sessions open in auto mode, the same as the PM, so messages between them arrive without an approval prompt.
# CONTINUE=1 resumes the member's recorded conversation (by its id; refused when that was for another branch or brief);
# RESUME=<id> resumes a specific one. Anything else is a new conversation: a pool member carries no context between tasks.
# WAIT=1 opens the session without starting task work.
# REPLACE=1 closes the member's open window first (`ringmaster close --force`); without it, team refuses to open a second
# session in a worktree that has one.
# MODEL=<id> opens the session on that model; left out, Claude Code's default.
# PROMPT=<text> replaces the opening prompt (`ringmaster reply --back` resumes a member with the reply as its prompt).
# AGENT=agy runs the member on Google's Antigravity CLI instead of Claude Code (T235, core/agy-member.mjs): in a slot
# only, one headless `agy -p` turn per start or resume, with MODEL picking the agy model (default: the strongest Gemini
# model `agy models` lists). The conversation id is agy's own, recorded by the launcher once its hooks answer. No WAIT.
#
# Pool members (eng1…eng<pool>) work in a slot (T103): one window per member that stays open, running core/slot.sh.
# team opens it only when it has none (once, on the machine's workspace) and otherwise writes the task's assignment for
# the loop to take: no new window, nothing takes focus. The member's Claude exits at its task's done (its Stop hook)
# and the window shows "<project>-<name> · free". SLOT=1 gives a member outside the pool a slot too (a trial); members
# named for a role (fable, harness, lev…) keep one window per task.
#
# Worktrees live in the config's `teamDir` (default ../<project>-team), one folder per member. A member keeps its
# worktree between tasks; the script switches it to the new branch, which needs a clean worktree. The config's `install`
# runs in the worktree first (e.g. "pnpm install --frozen-lockfile --silent"). The window's terminal and workspace come
# from the machine's config (`terminal`: ghostty or xdg-terminal-exec, found if left out; `workspace`: a Hyprland
# workspace for team windows, none if left out).
set -euo pipefail

here="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
# --base <branch> (T125), anywhere after the command: taken out before the positional arguments are read
base=""; rest=()
while [ $# -gt 0 ]; do
  if [ "$1" = --base ]; then [ -n "${2:-}" ] || { echo "ringmaster team: --base needs a branch" >&2; exit 2; }; base="$2"; shift 2
  else rest+=("$1"); shift; fi
done
set -- "${rest[@]}"
# The pool (core/pool.mjs): `pick` names the lowest free member, `auto` picks one and opens it, `prune` clears old
# worktrees outside the pool.
case "${1:-}" in
  pick|prune) exec node "$here/pool.mjs" "$@" ;;
  auto)
    shift; [ $# -ge 2 ] || { echo "usage: ringmaster team auto <branch> <brief> [<brief>…]" >&2; exit 2; }
    picked="$(node "$here/pool.mjs" pick)" || exit 1
    echo "ringmaster team: picked $picked" >&2
    set -- "$picked" "$@" ;;
esac
member="${1:?name}"; branch="${2:?branch}"; task="${3:?brief}"; task_ref="$task"
shift 2; given=("$@")
vars="$(node "$here/env.mjs" "$member")" || { echo "ringmaster team: no project here (run it in the project, or set RINGMASTER_PROJECT)" >&2; exit 2; }
eval "$vars"
repo="$project"
agent="${AGENT:-claude}"
case "$agent" in claude|agy) ;; *) echo "ringmaster team: AGENT=$agent isn't an agent here (claude or agy)" >&2; exit 2 ;; esac
dir="$team/$member"
# A stacked card (T125): its base must be a branch here; an existing branch must already hold it
from=main
if [ -n "$base" ]; then
  git -C "$repo" show-ref --quiet "refs/heads/$base" || { echo "ringmaster team: --base $base isn't a branch in $repo" >&2; exit 1; }
  [ "$base" != "$branch" ] || { echo "ringmaster team: --base can't be the branch itself ($branch)" >&2; exit 1; }
  if git -C "$repo" show-ref --quiet "refs/heads/$branch" && ! git -C "$repo" merge-base --is-ancestor "$base" "$branch"; then
    echo "ringmaster team: $branch exists and doesn't hold $base: rebase it onto $base first, or use a new branch" >&2; exit 1
  fi
  from="$base"
fi

# The card's tier (T104): an S card's brief is a paragraph or a short file (core/tiers.mjs small), several make a batch.
tier=""
if [ "$task" != - ] && [ -z "${CONTINUE:-}${RESUME:-}${WAIT:-}" ]; then
  tier="$(node "$here/tiers.mjs" tier "$branch" "${given[@]}")" || exit 1
  if [ "$tier" = S ]; then
    smalls="$(node "$here/tiers.mjs" small "$branch" "${given[@]}")" || exit 1
    mapfile -t small_files <<<"$smalls"
    task="${small_files[0]}"; task_ref="$(printf '%s, then ' "${small_files[@]}")"; task_ref="${task_ref%, then }"
    [ -n "${MODEL:-}" ] || [ "$agent" = agy ] || MODEL=sonnet
  elif [ ${#given[@]} -gt 1 ]; then
    echo "ringmaster team: only S cards go to one member as a batch (${given[*]})" >&2; exit 1
  fi
fi

# A new task needs a complete brief (the brief template): refuse one without its Target:, Done =, Stop if: and
# Settled: lines. Resuming (CONTINUE, RESUME, WAIT, or "-" for the task) skips the check, and so does an S card (above).
if [ "$task" != - ] && [ -z "${CONTINUE:-}${RESUME:-}${WAIT:-}" ] && [ "$tier" != S ]; then
  # A brief on disk (an absolute path, or one relative to the project or its data folder: the private notes folder) is
  # read from there and handed to the member by its absolute path; otherwise it is read from git (main, then the branch).
  on_disk=""
  case "$task" in /*) cands=("$task") ;; *) cands=("$repo/$task" "$data/$task") ;; esac
  for c in "${cands[@]}"; do [ -f "$c" ] && { on_disk="$(readlink -f "$c")"; break; }; done
  if [ -n "$on_disk" ]; then brief="$(cat "$on_disk")"; task_ref="$on_disk"
  else brief="$(git -C "$repo" show "main:$task" 2>/dev/null || git -C "$repo" show "$branch:$task" 2>/dev/null || true)"; fi
  [ -n "$brief" ] || { echo "ringmaster team: no brief $task (on $branch or main)" >&2; exit 1; }
  missing=()
  for f in 'Target:' 'Done =' 'Stop if:' 'Settled:'; do
    grep -qE "^(\*\*)?${f}" <<<"$brief" || missing+=("$f")
  done
  if [ ${#missing[@]} -gt 0 ]; then
    echo "ringmaster team: $task is missing ${missing[*]}. Start briefs with ringmaster new-task." >&2
    exit 1
  fi
fi
# One window per member: refuse while a session is open in this worktree, the one the registry started or any other.
# REPLACE=1 closes the registered one first, busy or not (core/sessions.mjs).
sessions="$here/sessions.mjs"
# a pool member works in its slot window (T103); SLOT=1 gives one to a member outside the pool
slot=""; if [ "${SLOT:-}" = 1 ] || node "$here/pool.mjs" slot-keep "$member" 2>/dev/null; then slot=1; fi
# an agy member (T235) runs one headless turn at a time, which only a slot runs; it has no window to wait in
if [ "$agent" = agy ]; then
  [ -n "$slot" ] || { echo "ringmaster team: AGENT=agy runs only in a slot (a pool member, or SLOT=1): $member has none" >&2; exit 2; }
  [ "${WAIT:-}" != 1 ] || { echo "ringmaster team: AGENT=agy has no WAIT: an agy member runs only with a task" >&2; exit 2; }
fi
# One `ringmaster team` per slot member at a time, from the check to the assignment: a second waits for the first, then
# finds the slot taken. Fd 8 is closed for everything started from here, so nothing outlives this script holding it.
if [ -n "$slot" ]; then
  slots="$(node "$here/slots.mjs" dir)"; mkdir -p "$slots"
  exec 8>"$slots/$member.team.lock"
  flock -w 120 8 || { echo "ringmaster team: another ringmaster team for $member has held its slot for 2 minutes; try again" >&2; exit 1; }
fi
# The conversation (MP1). A new task gets a new conversation, with an id of its own that the registry records.
# CONTINUE=1 resumes the member's recorded conversation by that id, and refuses when it was for another branch or brief:
# never "the latest in the worktree" (--continue), which in a reused worktree is the previous task's.
if [ -n "${RESUME:-}" ]; then sid="$RESUME"; CONTINUE=1
elif [ "${CONTINUE:-}" = 1 ]; then sid="$(node "$sessions" resume "$member" "$branch" "$task")" || exit 1
else sid="$(cat /proc/sys/kernel/random/uuid 2>/dev/null || node -e 'console.log(crypto.randomUUID())')"; fi
# fresh: a new task in a new conversation (not resumed, not WAIT, a brief given)
fresh=""; [ "${CONTINUE:-}" = 1 ] || [ "${WAIT:-}" = 1 ] || [ "$task" = - ] || fresh=1
if [ "${REPLACE:-}" = 1 ]; then node "$sessions" close "$member" --force >&2 || true; fi
node "$sessions" check "$member" "$dir" || exit 1
# a pool member's new task: the last task's scratch (/tmp/ringmaster/<project>/<member>/) goes, its context handoff stays
# (a tidy-up never blocks the task)
[ -z "$fresh" ] || node "$here/pool.mjs" clean-scratch "$member" >&2 || true

mkdir -p "$team"
if [ ! -d "$dir" ]; then
  if git -C "$repo" show-ref --quiet "refs/heads/$branch"; then git -C "$repo" worktree add "$dir" "$branch"
  else git -C "$repo" worktree add "$dir" -b "$branch" "$from"; fi
else
  # a new task in a reused worktree: the last task's ignored build output and caches go first (only from a clean
  # worktree; node_modules, .env* and the config's keepIgnored stay)
  [ -z "$fresh" ] || node "$here/pool.mjs" clean-ignored "$dir" >&2
  if git -C "$repo" show-ref --quiet "refs/heads/$branch"; then git -C "$dir" switch "$branch"
  else git -C "$dir" switch -c "$branch" "$from"; fi
fi
# the base, where every worktree reads it (the repo's common config): merge refuses the branch until the base is in
# main, and the base's merge tells this member to rebase (core/notices.mjs)
if [ -n "$base" ]; then git -C "$repo" config "branch.$branch.ringmasterBase" "$base"; echo "ringmaster team: $branch stacked on $base" >&2; fi
[ -z "$install" ] || (cd "$dir" && bash -c "$install" 8>&-)
# A member's commits write its progress line and its `now` (T86, core/commit-hook.mjs): a post-commit hook in the repo's
# config (git 2.54+), shared by the worktrees and acting only in a member's.
node "$here/commit-hook.mjs" install "$repo" || echo "ringmaster team: WARNING: the commit hook wasn't installed; report.sh progress still works" >&2
gv="$(git --version | grep -oE '[0-9]+\.[0-9]+' | head -1)"
if [ "${gv%%.*}" -lt 2 ] || { [ "${gv%%.*}" -eq 2 ] && [ "${gv#*.}" -lt 54 ]; }; then
  echo "ringmaster team: WARNING: git $gv runs no hooks from config (2.54+): $member's commits won't set its now; set it by hand (ringmaster status)" >&2
fi
# A new task's first inbox line, so the board, the alerts and the PM's Stop guard never read the last task's done or
# question as this one's.
if [ -n "$fresh" ]; then
  tid="$(basename "$task" .md)"; tid="${tid%%-*}"
  mkdir -p "$inbox"
  node -e 'const [f,text]=process.argv.slice(1); require("fs").appendFileSync(f, JSON.stringify({at:new Date().toISOString(),kind:"progress",text})+"\n")' "$inbox/$member.jsonl" "$tid started"
fi

# Builds at once: Claude sessions already running in other team worktrees. A fourth slows every one of them.
builds="$(for p in /proc/[0-9]*; do
  [ "$(cat "$p/comm" 2>/dev/null)" = claude ] || continue
  cwd="$(readlink "$p/cwd" 2>/dev/null)" || continue
  case "$cwd" in "$team"/*) rest="${cwd#"$team"/}"; [ "${rest%%/*}" = "$member" ] || echo "${rest%%/*}" ;; esac
done | sort -u | wc -l)"
if [ "$builds" -ge 3 ]; then
  echo "ringmaster team: WARNING: $builds team sessions are running already; $member makes $((builds + 1)). Check with the designer before running a fourth build at once." >&2
fi

report="$harness/current/core/report.sh"
first=""; [ ${#read_first[@]} -gt 0 ] && first="$(printf '%s, then ' "${read_first[@]}")"
full="$project_name-$member"
prompt="You are $full ($member on the board) on the $project_name team. You are in your own git worktree on branch $branch. Read ${first}$role (your role), then $task_ref (your task). Do the task completely, following your role's rules. Log each finished step with $report progress \"<what>\"; message the PM (session $pm_name) only when done, blocked or with a question."
# a small fix (T104): the light path
if [ "$tier" = S ]; then
  n=${#small_files[@]}; what="your small fix"; [ "$n" -gt 1 ] && what="your $n small fixes, a batch"
  prompt="You are $full ($member on the board) on the $project_name team. You are in your own git worktree on branch $branch. Read ${first}$role (your role), then $task_ref ($what). This is a small fix (tier S): stay inside each fix's Touches, one commit per fix with its code first (\"T110: …\"), run only the touched tests and the typecheck (no PC suite), and write a short report (what changed, the files, the check results) as your role says. The PM's reviewer reads the diff against each fix's Done = line. Message the PM (session $pm_name) only when done, blocked or with a question."
fi

tools=(
  "Bash(git:*)" "Bash(ls:*)" "Bash(cat:*)" "Bash(grep:*)" "Bash(rg:*)" "Bash(find:*)" "Bash($report:*)"
  "Bash(head:*)" "Bash(tail:*)" "Bash(wc:*)" "Bash(sed:*)" "Bash(node:*)" "Bash(python3:*)" "Bash(mkdir:*)"
  "${extra_tools[@]}"
)

# Start from a clean Claude environment. Launched from inside another session (the PM), the new session would otherwise
# inherit that session's ID and messaging socket, register as its child and be unreachable by name. Nor is it the PM.
for v in $(env | grep -o '^CLAUDE[A-Z_]*'); do unset "$v"; done
unset RINGMASTER_PM
export RINGMASTER_PROJECT="$project" PATH="$harness/current/bin:$PATH"

# resumed by id, or a new conversation with the id the registry records
cont=(--session-id "$sid")
if [ "${CONTINUE:-}" = 1 ]; then
  cont=(--resume "$sid")
  prompt="Your session was restarted and this is the same conversation. Carry on with your task from where you left off; check git status first, since a tool call may have been cut off."
fi
# WAIT=1: open the session but take no task until the designer or pm gives one.
if [ "${WAIT:-}" = 1 ]; then
  prompt="Your session was (re)opened. Read ${first}$role. Then stop and wait: do no task work until the designer or the PM (session $pm_name) tells you to."
fi
[ -z "${PROMPT:-}" ] || prompt="$PROMPT"

# The window runs claude through a small wrapper so an early exit shows its error instead of the
# window vanishing.
model=(); [ -n "${MODEL:-}" ] && model=(--model "$MODEL")
# The team's hooks (core/settings/team-settings.json), from the harness copy so a merge to main reaches them.
settings=(); hs="$harness/current/core/settings/team-settings.json"
[ -f "$hs" ] && settings=(--settings "$hs")
# The mailbox (T101): a mod that puts the PM's replies in as the member's next prompt while it sits idle between turns.
mailbox=(); [ -d "$harness/current/mailbox" ] && mailbox=(--plugin-dir "$harness/current/mailbox")
cmd=(claude "${cont[@]}" "${model[@]}" "${settings[@]}" "${mailbox[@]}" --name "$full" --permission-mode auto --allowedTools "${tools[@]}" -- "$prompt")
# an agy member (T235): its launcher runs the turn (the allowance, the hooks, agy, the heartbeat, the conversation id),
# from the harness copy as Claude's hooks are; a resume names agy's conversation
if [ "$agent" = agy ]; then
  acore="$harness/current/core"; [ -f "$acore/agy-member.mjs" ] || acore="$here"
  conv=(); [ "${CONTINUE:-}" = 1 ] && conv=(--conversation "$sid")
  cmd=(node "$acore/agy-member.mjs" run --name "$member" --branch "$branch" --task "$task" --core "$acore" "${conv[@]}" "${model[@]}" -- "$prompt")
fi
wrapped=(sh -c '"$@"; code=$?; printf "\n[claude exited with %s] Press Enter to close.\n" "$code"; read _' sh "${cmd[@]}")

[ -n "$terminal" ] || { command -v ghostty >/dev/null && terminal=ghostty || terminal=xdg-terminal-exec; }
# Team windows go to the machine's `workspace`, so the designer's desktop stays clear. Hyprland only; the window is
# moved silently once it appears (a few seconds at most), and the window that had focus gets it back. $1: the window's
# title, or its start ending in "*".
to_workspace() {
  local ws="$workspace" addr prev
  [ -n "$ws" ] && command -v hyprctl >/dev/null || return 0
  prev="$2"
  for _ in $(seq 1 25); do
    addr=$(hyprctl clients -j 2>/dev/null | python3 -c 'import json,sys; t=sys.argv[1]; m=(lambda x: x.startswith(t[:-1])) if t.endswith("*") else (lambda x: x==t); print(next((c["address"] for c in json.load(sys.stdin) if m(c.get("title",""))), ""))' "$1" 2>/dev/null)
    if [ -n "$addr" ]; then
      hyprctl dispatch "hl.dsp.window.move({ workspace = \"$ws\", follow = false, window = \"address:$addr\" })" >/dev/null 2>&1 || hyprctl dispatch movetoworkspacesilent "$ws,address:$addr" >/dev/null 2>&1
      if [ -n "$prev" ] && [ "$prev" != "$addr" ]; then hyprctl dispatch "hl.dsp.focus({ window = \"address:$prev\" })" >/dev/null 2>&1 || hyprctl dispatch focuswindow "address:$prev" >/dev/null 2>&1; fi
      break
    fi
    sleep 0.2
  done
}
focused() { command -v hyprctl >/dev/null && hyprctl activewindow -j 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin).get("address",""))' 2>/dev/null || true; }

if [ -n "$slot" ]; then
  # The slot (T103): its window opens only when its loop isn't running; the task goes to it as an assignment. The loop
  # calls the harness through $RINGMASTER_HARNESS/current each time, never this release's folder (a sync removes it).
  if ! node "$here/slots.mjs" open "$member"; then
    poolflag=(); [ -z "${SLOT:-}" ] && poolflag=(--pool)
    loop=(env RINGMASTER_HARNESS="$harness" bash "$here/slot.sh" "$slots" "$member" "$full" "$project" "${poolflag[@]}")
    prev="$(focused)"
    unit="slot-$member"
    if [ "$terminal" = ghostty ]; then
      launch=(setsid -f)
      if command -v systemd-run >/dev/null; then unit="ringmaster-$project_name-$member-slot-$(date +%s)"; launch=(systemd-run --user --quiet --collect --unit "$unit"); fi
      "${launch[@]}" ghostty --working-directory="$dir" -e "${loop[@]}" >/dev/null 2>&1 8>&-
    else
      (cd "$dir" && setsid -f "$terminal" "${loop[@]}" >/dev/null 2>&1 8>&-)
    fi
    node "$sessions" slot "$member" "$unit" "$dir"
    opened=1
  fi
  # every start in a slot gets an inbox line (a fresh one has "<ID> started"), so the last task's done never ends this
  # Claude at its first Stop (core/member-notes.mjs)
  if [ -z "$fresh" ]; then
    mkdir -p "$inbox"
    node -e 'const [f,text]=process.argv.slice(1); require("fs").appendFileSync(f, JSON.stringify({at:new Date().toISOString(),kind:"progress",text})+"\n")' "$inbox/$member.jsonl" "resumed in its slot on $branch"
  fi
  node "$here/slots.mjs" assign "$member" "$dir" "$branch" "$task" "$sid" "${MODEL:-}" -- "${cmd[@]}" || exit 1
  node "$sessions" assign "$member" "$branch" "$task"
  [ -z "${opened:-}" ] || to_workspace "$full · *" "$prev"
  # an agy member's launcher records its conversation itself: agy picks the id, and the run's heartbeat brings it
  [ "$agent" = agy ] || node "$sessions" remember "$member" "$sid" "$branch" "$task"
  if [ -n "${opened:-}" ]; then echo "Opened $member in $dir on $branch (its slot window, opened now)"
  else echo "Opened $member in $dir on $branch (in its slot window)"; fi
  exit 0
fi
if [ "$terminal" = ghostty ]; then
  # systemd-run starts the window under the user's systemd, so it doesn't belong to (or die with)
  # whatever session ran this script.
  # The unit is named, and registered, so the harness can close the window when the work is done (core/sessions.mjs).
  unit=""; launch=(setsid -f)
  if command -v systemd-run >/dev/null; then unit="ringmaster-$project_name-$member-$(date +%s)"; launch=(systemd-run --user --quiet --collect --unit "$unit"); fi
  "${launch[@]}" ghostty --title="$full · $branch" --working-directory="$dir" -e "${wrapped[@]}" >/dev/null 2>&1
  if [ -n "$unit" ]; then node "$sessions" add "$member" "$unit" "$dir" "$branch" "$task"; fi
  to_workspace "$full · $branch" ""
else
  (cd "$dir" && setsid -f "$terminal" "${wrapped[@]}" >/dev/null 2>&1)
fi
node "$sessions" remember "$member" "$sid" "$branch" "$task"
echo "Opened $member in $dir on $branch"
