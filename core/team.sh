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
# prompt (touched tests on the PC, typecheck in the laptop's slot, a short report). Up to 4 S cards that touch the same files go to one member as a
# batch: one branch, the briefs one after another (`team <name> fix/t110-t111 <brief> <brief>`), a commit per fix.
#
# Sessions open in auto mode, the same as the PM, so messages between them arrive without an approval prompt.
# CONTINUE=1 resumes the member's recorded conversation (by its id; refused when that was for another branch or brief);
# RESUME=<id> resumes a specific one. Anything else is a new conversation: a pool member carries no context between tasks.
# WAIT=1 opens the session without starting task work.
# REPLACE=1 closes the member's open window first (`ringmaster close --force`); without it, team refuses to open a second
# session in a worktree that has one.
# MODEL=<id> opens the session on that model; left out, the card's pick (if any), else Opus on Claude (T562: never
# the designer's own Claude Code default) and agy's own Gemini on agy.
# EFFORT=<level> sets the session's effort (low, medium, high, xhigh, max on Claude; low, medium, high, xhigh on agy),
# overriding the card's pick (T408).
# PICK_WHY=<why> says why MODEL=/EFFORT= override the card (T467): it goes on the launch's stamp; an override without it
# warns and is stamped with no reason. Experiment sides are the launcher's (T474, core/experiments.mjs): a fresh V or L
# card is put on a side of E1 (check: a self-check block on its opening prompt; plain: none), kept for every later launch
# of the card, and stamped experiment E1 with that side. SIDE=<side> with PICK_WHY=<why> on a fresh launch overrides the
# block one card gets (stamped sideRan, listed in E1.json's overrides), never the side it is analysed on. On a card with
# no E1 side, EXPERIMENT=<name> and SIDE=<name> are recorded on the stamp as given. Every start or resume of a task (not WAIT, not task "-") puts one `launched` event on the metrics
# log with the model and effort and where each came from (core/stamps.mjs); a stamp never fails the launch.
# PROMPT=<text> is added after the opening prompt, never in place of it (T428: the opening prompt carries "report done";
# a PROMPT that replaced it left two members idle with finished work): `ringmaster reply --back` resumes a member with
# the reply this way.
# AGENT=agy runs the member on Google's Antigravity CLI instead of Claude Code (T235, core/agy-member.mjs): in a slot
# only, one headless `agy -p` turn per start or resume, with MODEL/EFFORT resolved against `agy models` (default: newest
# Gemini version at medium, or the next effort up). The conversation id is agy's own, recorded by the launcher once its
# hooks answer. No WAIT.
# AGENT=codex runs the member on OpenAI's Codex CLI (T645, core/codex-member.mjs), as agy does: in a slot only, one
# headless `codex exec` turn per start or resume, on MODEL (default gpt-6.3-astra, Astra 6.3) at EFFORT (low, medium,
# high, xhigh; default medium). The conversation id is Codex's thread id, recorded by the launcher. No WAIT.
# AGY_PAST_FLOOR=<decide id> (T294, D-agyfloor) is the designer's one-off go for this start to run under the 30% allowance
# floor: the id must be a decide they answered (decided.md, or on the board) and not used before; it's checked here and
# again by the launcher, which marks it used only when the allowance is under the floor. The run's resumes need no go.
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
# workspace for team windows, none if left out). Every window opens through core/open-window (T271).
#
# Hidden members (T289): with the machine's `memberWindows` "hidden" (the default) and tmux installed, a member's slot
# or window is no window at all: it runs in a detached tmux session, <project>-<name> on the server ringmaster-<project>
# (`tmux -L ringmaster-<project> attach -t <project>-<name>` shows it; the board's Watch does too), under its systemd
# scope where systemd-run is, else found by its pid file, and is registered with its session. "windows", or no tmux,
# opens windows as before.
set -euo pipefail

here="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
# --base <branch> (T125), anywhere after the command: taken out before the positional arguments are read
base=""; rest=()
while [ $# -gt 0 ]; do
  if [ "$1" = --base ]; then [ -n "${2:-}" ] || { echo "ringmaster team: --base needs a branch" >&2; exit 2; }; base="$2"; shift 2
  else rest+=("$1"); shift; fi
done
set -- "${rest[@]}"
# before any git (T996): the config's teamDir, publicRepo and allowedTools came with the repo, and may be options in disguise
# and nothing a member would run or use may have changed since the project was agreed to (T998)
asks=start; case "${1:-}" in pick|prune) asks=check ;; esac
node "$here/setup/projects.mjs" "$asks" || exit 2
# The pool (core/pool.mjs): `pick` names the lowest free member, `auto` picks one and opens it, `prune` clears old
# worktrees outside the pool.
case "${1:-}" in
  pick|prune) exec node "$here/pool.mjs" "$@" ;;
  auto)
    shift; [ $# -ge 2 ] || { echo "usage: ringmaster team auto <branch> <brief> [<brief>…]" >&2; exit 2; }
    # its card (T561): with no member free, the reasons go on the card's hold when it is still queued
    picked="$(node "$here/pool.mjs" pick --card "$1" "$2")" || exit 1
    echo "ringmaster team: picked $picked" >&2
    set -- "$picked" "$@" ;;
esac
member="${1:?name}"; branch="${2:?branch}"; task="${3:?brief}"; task_ref="$task"
shift 2; given=("$@")
vars="$(node "$here/env.mjs" "$member")" || { echo "ringmaster team: no project here (run it in the project, or set RINGMASTER_PROJECT)" >&2; exit 2; }
eval "$vars"
repo="$project"
# A member branches from main (T282): a project with no first save on main stops here, with the line that makes one,
# before any worktree is touched. team never commits itself.
if ! git -C "$repo" rev-parse --verify -q "refs/heads/main^{commit}" >/dev/null; then
  on="$(git -C "$repo" symbolic-ref -q --short HEAD || true)"
  if ! git -C "$repo" rev-parse --verify -q "HEAD^{commit}" >/dev/null && [ -z "$(git -C "$repo" for-each-ref --count=1 refs/heads)" ]; then
    fix="git commit --allow-empty -m 'Start the project'"; [ -z "$on" ] || [ "$on" = main ] || fix="git branch -m main && $fix"
    echo "ringmaster team: This project has no first save on main yet. Run, in $repo: $fix" >&2
  else
    git -C "$repo" rev-parse --verify -q "HEAD^{commit}" >/dev/null || on=""
    echo "ringmaster team: This project has no main branch${on:+: its work is on $on}. Run, in $repo: git branch -m ${on:-<your branch>} main" >&2
  fi
  exit 1
fi
claude_bin="${CLAUDE_BIN:-claude}"
agent="${AGENT:-claude}"
case "$agent" in claude|agy|codex) ;; *) echo "ringmaster team: AGENT=$agent isn't an agent here (claude, agy or codex)" >&2; exit 2 ;; esac
# where the agent/model/effort came from: env (AGENT=/MODEL=/EFFORT=), card (taken.json, T407/T408), tier (the S
# default), or recorded (resume); none is the agent's own default. reply --back's agy resume passes its conversation's
# model with MODEL_FROM=recorded, so it isn't stamped as the PM's override (T467).
agent_from=""; [ -z "${AGENT:-}" ] || agent_from=env
# (MODEL is trimmed first: " best " is best, and a MODEL of spaces is none, T562)
MODEL="$(printf %s "${MODEL:-}" | tr -d '[:space:]')"
model_from=""; [ -z "${MODEL:-}" ] || model_from=env
[ "${MODEL_FROM:-}" != recorded ] || [ -z "${MODEL:-}" ] || model_from=recorded
effort="${EFFORT:-}"
effort_from=""; [ -z "${EFFORT:-}" ] || effort_from=env
[ "${EFFORT_FROM:-}" != recorded ] || [ -z "${EFFORT:-}" ] || effort_from=recorded
dir="$team/$member"
# git does as a folder's own files say: only in a worktree of the project (T996)
[ ! -e "$dir" ] || node "$here/setup/projects.mjs" check "$member" || exit 2
# A stacked card (T125): its base must be a branch here; an existing branch must already hold it
from=main
if [ -n "$base" ]; then
  git -C "$repo" show-ref --quiet "refs/heads/$base" || { echo "ringmaster team: --base $base isn't a branch in $repo" >&2; exit 1; }
  [ "$base" != "$branch" ] || { echo "ringmaster team: --base can't be the branch itself ($branch)" >&2; exit 1; }
  if git -C "$repo" show-ref --quiet "refs/heads/$branch" && ! git -C "$repo" merge-base --is-ancestor "$base" "$branch"; then
    echo "ringmaster team: $branch exists and doesn't hold $base: merge $base into it first, or use a new branch" >&2; exit 1
  fi
  from="$base"
fi

load_brief() {
  local task="$1" on_disk="" cands c
  # A brief on disk (an absolute path, or one relative to the project or its data folder: the private notes folder) is
  # read from there and handed to the member by its absolute path; otherwise it is read from git (main, then the branch).
  case "$task" in /*) cands=("$task") ;; *) cands=("$repo/$task" "$data/$task") ;; esac
  for c in "${cands[@]}"; do [ -f "$c" ] && { on_disk="$(readlink -f "$c")"; break; }; done
  if [ -n "$on_disk" ]; then brief="$(cat "$on_disk")"; task_ref="$on_disk"
  else brief="$(git -C "$repo" show --end-of-options "main:$task" 2>/dev/null || git -C "$repo" show --end-of-options "$branch:$task" 2>/dev/null || true)"; fi
}

# The agent, model and effort with no overrides (T407, T408): a resume (CONTINUE=1, RESUME=<id>) carries on in the
# agent its conversation was recorded with, on its model unless MODEL says otherwise (as core/reply.mjs does), so a
# Gemini card's conversation never goes to claude --resume; anything else takes the card's pick from taken.json.
# Fresh AGENT= must match the board default or the designer’s card pick. A change drops incompatible model/effort.
# A Claude model (MODEL=opus…) with no AGENT on a Gemini card or conversation is refused: agy would read it as its own.
card_agent=""; card_model=""; card_effort=""; card_model_by=""; card_agent_by=""; card_ids=""; fresh=""
if [ -z "${RESUME:-}" ] && [ "${CONTINUE:-}" != 1 ] && [ "$task" != - ]; then
  card_pick="$(node "$here/tiers.mjs" pick "$branch" "${given[@]}")" || exit 1
  { IFS= read -r card_agent || true; IFS= read -r card_model || true; IFS= read -r card_effort || true; IFS= read -r card_model_by || true;
    IFS= read -r card_agent_by || true; IFS= read -r card_ids || true; } <<<"$card_pick"
  if [ "${WAIT:-}" != 1 ]; then
    fresh=1
    # A card still in Queued isn't started (T897): untaken, it runs outside the harness line and every overlap check
    node "$here/tiers.mjs" untaken "$branch" "${given[@]}" ${base:+--base "$base"} || exit 1
  fi
fi
if [ -z "$agent_from" ] || [ -n "$fresh" ]; then
  if [ -n "${RESUME:-}" ] || [ "${CONTINUE:-}" = 1 ]; then
    rsid="${RESUME:-}"
    [ -n "$rsid" ] || rsid="$(node "$here/sessions.mjs" resume "$member" "$branch" "$task")" || exit 1
    # (its arguments by env: a module path in argv[1] would read as sessions.mjs run as the command)
    rec="$(TEAM_MOD="$here/sessions.mjs" TEAM_NAME="$member" TEAM_BRANCH="$branch" TEAM_SID="$rsid" node --input-type=module -e '
      const { TEAM_MOD: mod, TEAM_NAME: name, TEAM_BRANCH: branch, TEAM_SID: sid } = process.env;
      const { lastAll, recordedFor } = await import(mod);
      const r = [recordedFor(name, branch), lastAll()[name]].find(x => x?.session === sid);
      console.log(["agy", "codex"].includes(r?.agent) ? [r.agent, r.model ?? "", r.effort ?? ""].join("\t") : "");')" || exit 1
    rec_agent=""; rec_model=""; rec_effort=""; [ -z "$rec" ] || IFS=$'\t' read -r rec_agent rec_model rec_effort <<<"$rec"
    case "$rec_agent" in
      agy) agent=agy; agent_from=recorded; what="the conversation $rsid ran on Gemini (agy)" ;;
      codex) agent=codex; agent_from=recorded; what="the conversation $rsid ran on Codex" ;;
    esac
  else
    picked=()
    if [ -n "$fresh" ]; then
      picked+=("--fresh=${card_ids:-$branch}")
      if [ "$card_agent_by" = designer ] || { [ -z "$card_agent" ] && [ "$card_model_by" = designer ]; }; then picked+=(--designer); fi
      if [ -n "$card_model" ] || [ "$card_effort" = max ]; then picked+=(--picked); fi
    elif [ -n "$card_model$card_effort" ]; then picked+=(--picked); fi
    if [ -n "$fresh" ] && [ -z "$agent_from$card_agent$card_model" ] && [ "$card_effort" != max ]; then
      for ref in "${given[@]}"; do
        if (load_brief "$ref"; grep -qiE '^Codex:[[:space:]]*[0-9]+[[:space:]]*runs?\b' <<<"${brief:-$ref}"); then picked+=(--budget); break; fi
      done
    fi
    wh_res="$(node "$here/pm-config.mjs" worker-harness --data "$data" --pm "${RINGMASTER_PM_HARNESS:-}" --card "$card_agent" "${picked[@]}" --tsv)" || exit 1
    IFS=$'\t' read -r agent agent_from <<<"$wh_res"
    case "$agent:$agent_from" in
      *:env) what="AGENT=$agent" ;;
      claude:budget) echo "ringmaster team: defaulting to AGENT=claude (the brief has a Codex budget: Codex can't run Codex)" >&2 ;;
      agy:card) what="the card asks for Gemini" ;;
      codex:card) what="the card asks for Codex" ;;
      agy:pm)
        what="the PM harness is Gemini (agy)"
        echo "ringmaster team: defaulting to AGENT=agy (matching PM harness)" >&2 ;;
      agy:setting|codex:setting)
        what="the project default worker harness is Codex"
        [ "$agent" != agy ] || what="the project default worker harness is Gemini (agy)"
        echo "ringmaster team: defaulting to AGENT=$agent (project workerHarness setting)" >&2 ;;
    esac
  fi
  if [ "$agent_from" != env ] && [ "$agent" = agy ] && [ -n "${MODEL:-}" ]; then
    case "$(printf %s "$MODEL" | tr '[:upper:]' '[:lower:]')" in
      claude*|opus*|sonnet*|haiku*|fable*|default|best)
        echo "ringmaster team: MODEL=$MODEL is a Claude model, but $what: leave MODEL out to use the Gemini card or default model" >&2; exit 2 ;;
    esac
  fi
  if [ "$agent_from" != env ] && [ "$agent" = codex ] && [ -n "${MODEL:-}" ]; then
    case "$(printf %s "$MODEL" | tr '[:upper:]' '[:lower:]')" in
      claude*|opus*|sonnet*|haiku*|fable*|default|best|gemini*)
        echo "ringmaster team: MODEL=$MODEL isn't a Codex model, but $what: leave MODEL out to use the Codex card or default model" >&2; exit 2 ;;
    esac
  fi
  if [ "$agent_from" = recorded ] && [ -z "${MODEL:-}" ] && [ -n "$rec_model" ]; then MODEL="$rec_model"; model_from=recorded; fi
  if [ "$agent_from" = recorded ] && [ -z "$effort" ] && [ -n "${rec_effort:-}" ]; then effort="$rec_effort"; effort_from=recorded; fi
fi
# Apply the card's model and effort when they belong to the chosen agent and weren't overridden by env
if [ -z "${RESUME:-}" ] && [ "${CONTINUE:-}" != 1 ] && [ "$task" != - ]; then
  card_eff_agent="${card_agent:-claude}"
  if [ -n "$fresh" ] && [ -z "$card_agent$card_model" ] && [ "$card_effort" != max ]; then card_eff_agent="$agent"; fi
  if [ "$card_eff_agent" = "$agent" ]; then
    if [ -z "$model_from" ] && [ -n "$card_model" ]; then MODEL="$card_model"; model_from=card; fi
    if [ -z "$effort_from" ] && [ -n "$card_effort" ]; then effort="$card_effort"; effort_from=card; fi
  fi
fi
# A resume of a Claude conversation (none records its model) takes the card's model from taken.json, so a send-back
# keeps the designer's pick (Fable, Sonnet…) rather than Opus (T562). A card that can't be read leaves it to Opus.
if { [ -n "${RESUME:-}" ] || [ "${CONTINUE:-}" = 1 ]; } && [ "$agent" = claude ] && [ -z "$model_from" ]; then
  pick_tasks=("${given[@]}"); [ ${#pick_tasks[@]} -gt 0 ] || pick_tasks=(-)
  card_pick="$(node "$here/tiers.mjs" pick "$branch" "${pick_tasks[@]}" 2>/dev/null)" || card_pick=""
  { IFS= read -r card_agent || true; IFS= read -r card_model || true; IFS= read -r card_effort || true; IFS= read -r card_model_by || true; } <<<"$card_pick"
  if [ "${card_agent:-claude}" = claude ] && [ -n "$card_model" ]; then MODEL="$card_model"; model_from=card; fi
fi
# Validate effort (T408): Claude accepts low/medium/high/xhigh/max; Gemini (agy) and Codex refuse max
if [ -n "$effort" ]; then
  effort="$(printf %s "$effort" | tr '[:upper:]' '[:lower:]')"
  case "$effort" in
    default) effort="" ;;
    low|medium|high|xhigh) ;;
    max)
      if [ "$agent" = agy ]; then
        if [ "$effort_from" = card ]; then
          echo "ringmaster team: the card asks for Max effort on Gemini, which agy doesn't offer (available: low, medium, high, xhigh): use EFFORT=xhigh" >&2
        else
          echo "ringmaster team: EFFORT=max isn't offered for Gemini (agy offers low, medium, high, xhigh): use EFFORT=xhigh" >&2
        fi
        exit 2
      fi
      if [ "$agent" = codex ]; then
        echo "ringmaster team: Max effort isn't offered on Codex (low, medium, high, xhigh): use EFFORT=xhigh" >&2; exit 2
      fi
      ;;
    *)
      echo "ringmaster team: EFFORT=$effort isn't a valid effort (expected low, medium, high, xhigh, max)" >&2; exit 2 ;;
  esac
fi

# The card's tier (T104): an S card's brief is a paragraph or a short file (core/tiers.mjs small), several make a batch.
tier=""
if [ "$task" != - ] && [ -z "${CONTINUE:-}${RESUME:-}${WAIT:-}" ]; then
  tier="$(node "$here/tiers.mjs" tier "$branch" "${given[@]}")" || exit 1
  if [ "$tier" = S ]; then
    smalls="$(node "$here/tiers.mjs" small "$branch" "${given[@]}")" || exit 1
    small_files=(); while IFS= read -r l; do small_files+=("$l"); done <<<"$smalls"
    # an S brief can't ask for what the S tier skips: a whole test suite (T372, core/brief-checks.mjs small)
    for f in "${small_files[@]}"; do
      if ! why="$(node "$here/brief-checks.mjs" small "$f")"; then
        [ -n "$why" ] || { echo "ringmaster team: the brief check failed on $f" >&2; exit 1; }
        echo "ringmaster team: $f: $why" >&2
        exit 1
      fi
    done
    task="${small_files[0]}"; task_ref="$(printf '%s, then ' "${small_files[@]}")"; task_ref="${task_ref%, then }"
    if [ -z "${MODEL:-}" ] && [ "$agent" = claude ]; then MODEL=sonnet; model_from=tier; fi
  elif [ ${#given[@]} -gt 1 ]; then
    echo "ringmaster team: only S cards go to one member as a batch (${given[*]})" >&2; exit 1
  fi
fi
# A Claude member never opens on the designer's own Claude Code default (T562, D-membermodel): with no model from
# MODEL=, the card, the S tier or a recorded (agy) conversation, it opens on Opus. A resume of a Claude conversation
# has no recorded model, so it opens on Opus too. agy picks its own Gemini; Codex opens on Astra 6.3 (codex-member.mjs).
if [ -z "${MODEL:-}" ] && [ "$agent" = claude ]; then MODEL=opus; model_from=default-opus; fi
# Fable only when the designer says (T562, D259: "never to fable unless I say"): a Fable model is refused unless it is
# the card's and the card records the designer's board pick (modelBy: designer, which next take carries over). Only
# the board's New task records it (core/board/actions.mjs parsePick refuses Fable elsewhere; the tool guard refuses the
# PM's hand writes to next.json and taken.json and a model posted to /api/action, D-T562fable). The aliases default and
# best are refused from anywhere, the card too: they resolve to the designer's own default or the newest model, which
# can be Fable.
case "$(printf %s "${MODEL:-}" | tr '[:upper:]' '[:lower:]')" in
  default|best)
    echo "ringmaster team: the model $MODEL ($model_from) can resolve to Fable, the designer's own default: name opus, sonnet or haiku, set the card's model on the board, or leave MODEL out (Opus)" >&2; exit 2 ;;
  fable*|claude-fable*)
    if [ "$model_from" != card ]; then
      echo "ringmaster team: MODEL=$MODEL is Fable; members run on Fable only when the designer says: set the card's model to Fable on the board, or leave MODEL out (Opus)" >&2; exit 2
    elif [ "$card_model_by" != designer ]; then
      echo "ringmaster team: the card's model is $MODEL, but the designer didn't pick it on the board (no modelBy: designer on the card in taken.json): MODEL=opus opens $member on Opus, or ask the designer for Fable on the board" >&2; exit 2
    fi ;;
esac

# A new task needs a complete brief (the brief template): refuse one without its Target:, Done =, Stop if: and
# Settled: lines. Resuming (CONTINUE, RESUME, WAIT, or "-" for the task) skips the check, and so does an S card (above).
if [ "$task" != - ] && [ -z "${CONTINUE:-}${RESUME:-}${WAIT:-}" ] && [ "$tier" != S ]; then
  load_brief "$task"
  [ -n "$brief" ] || { echo "ringmaster team: no brief $task (on $branch or main)" >&2; exit 1; }
  missing=()
  for f in 'Target:' 'Done =' 'Stop if:' 'Settled:'; do
    grep -qE "^(\*\*)?${f}" <<<"$brief" || missing+=("$f")
  done
  if [ ${#missing[@]} -gt 0 ]; then
    echo "ringmaster team: $task is missing ${missing[*]}. Start briefs with ringmaster new-task." >&2
    exit 1
  fi
  # A brief whose Touches names a check file asks for the dry run on every project, or says why it needs none
  # (D-dryall, T371; core/brief-checks.mjs)
  if ! why="$(node "$here/brief-checks.mjs" dryall - <<<"$brief")"; then
    [ -n "$why" ] || { echo "ringmaster team: the brief check failed on $task" >&2; exit 1; }
    echo "ringmaster team: $task: $why" >&2
    exit 1
  fi
  # T509: a Concepts: line names at most three concept files, each saved (core/concepts.mjs); read again from the
  # worktree for the prompt below
  if ! why="$(node "$here/concepts.mjs" brief "$repo" "$repo" <<<"$brief" 2>&1 >/dev/null)"; then
    echo "ringmaster team: $task: ${why:-the concepts check failed}" >&2
    exit 1
  fi
fi
# A brief judged by ear or eye whose Done = sets a number the designer never gave: a warning, never a refusal (T437,
# D-T262fixes; core/brief-checks.mjs judged). An S batch checks each of its briefs.
if [ "$task" != - ] && [ -z "${CONTINUE:-}${RESUME:-}${WAIT:-}" ]; then
  if [ "$tier" = S ]; then judged_in=("${small_files[@]}"); else judged_in=(-); fi
  for f in "${judged_in[@]}"; do
    if [ "$f" = - ]; then why="$(node "$here/brief-checks.mjs" judged - <<<"$brief")" && continue; name="$task"
    else why="$(node "$here/brief-checks.mjs" judged "$f")" && continue; name="$f"; fi
    [ -n "$why" ] && echo "ringmaster team: warning: $name: $why" >&2
  done
fi
# One window per member: refuse while a session is open in this worktree, the one the registry started or any other.
# REPLACE=1 closes the registered one first, busy or not (core/sessions.mjs).
sessions="$here/sessions.mjs"
# a pool member works in its slot window (T103); SLOT=1 gives one to a member outside the pool
slot=""; if [ "${SLOT:-}" = 1 ] || node "$here/pool.mjs" slot-keep "$member" 2>/dev/null; then slot=1; fi
# an agy or Codex member (T235, T645) runs one headless turn at a time, which only a slot runs; it has no window to wait in
if [ "$agent" != claude ]; then
  agent_word=Gemini; a_member="an agy member"; [ "$agent" = agy ] || { agent_word=Codex; a_member="a Codex member"; }
  if [ -z "$slot" ]; then
    case "$agent_from" in
      card) echo "ringmaster team: the card asks for $agent_word, which runs only on a pool member (ringmaster team auto …), and $member isn't one" >&2 ;;
      recorded) echo "ringmaster team: $what, which runs only on a pool member, and $member isn't one" >&2 ;;
      setting|pm) echo "ringmaster team: $what, which runs only on a pool member (ringmaster team auto …), and $member isn't one" >&2 ;;
      *) echo "ringmaster team: AGENT=$agent runs only in a slot (a pool member, or SLOT=1): $member has none" >&2 ;;
    esac
    exit 2
  fi
  if [ "${WAIT:-}" = 1 ]; then
    if [ "$agent_from" = env ]; then echo "ringmaster team: AGENT=$agent has no WAIT: $a_member runs only with a task" >&2
    else echo "ringmaster team: $what, and $a_member has no WAIT (it runs only with a task): AGENT=claude WAIT=1 opens $member on Claude to wait" >&2; fi
    exit 2
  fi
  # The harness makes a Codex member's commits, and refuses them on a branch with no card code (codex-member.mjs
  # finishRun): a new conversation, with a brief or "-", stops here instead, read by the same branchCodes (T785). A
  # Gemini member commits its own, and is held to the same names. (By env: see TEAM_MOD above.)
  if [ -z "${RESUME:-}" ] && [ "${CONTINUE:-}" != 1 ]; then
    codes="$(TEAM_MOD="$here/board/origins.mjs" TEAM_BRANCH="$branch" node --input-type=module -e '
      const { branchCodes } = await import(process.env.TEAM_MOD);
      console.log(branchCodes(process.env.TEAM_BRANCH).join(" "));')" || exit 1
    if [ -z "$codes" ]; then
      # the brief's card (card_ids: its file name's code first); a brief with none leaves the place to fill in
      code="$(printf %s "${card_ids%%,*}" | tr '[:upper:]' '[:lower:]')"
      prefix=feature; case "$branch" in */*) prefix="${branch%/*}" ;; esac
      named="$prefix/${code:-<card>}-${branch##*/}"
      # a new name for an existing branch would start again from main, without its commits: rename it (the command is
      # quoted for a shell, and left out while the card is a place to fill in); never main, which every start needs
      rename=""
      if [ "$branch" != main ] && git -C "$repo" show-ref --quiet "refs/heads/$branch"; then
        rename=" ($branch exists: rename it first"; [ -z "$code" ] || rename="$rename, $(printf 'git branch -m -- %q %q' "$branch" "$named")"
        rename="$rename)"
      fi
      needs="$a_member's commits need one"; [ "$agent" = codex ] || needs="$a_member's branch needs one"
      echo "ringmaster team: $branch carries no card code, and $needs: use e.g. $named$rename" >&2
      exit 2
    fi
  fi
fi
# Check the executable before a fresh assignment can mark a slot busy.
# Carry the same user-local and mise search paths as the board into the slot.
if [ -z "${CONTINUE:-}${RESUME:-}${WAIT:-}" ] && [ "$task" != - ]; then
  case "$agent" in
    claude) worker_bin="$claude_bin" ;;
    agy) worker_bin="${AGY_BIN:-agy}" ;;
    codex) worker_bin="${CODEX_BIN:-codex}" ;;
  esac
  PATH="$(node "$here/pm-config.mjs" harness-path)" || exit 2
  export PATH
  if ! type -P -- "$worker_bin" >/dev/null; then
    echo "ringmaster team: $agent is unavailable ($worker_bin not found). Install $agent on PATH or choose another worker for this card." >&2
    exit 2
  fi
fi
if [ "$agent" = agy ]; then
  if [ -n "${AGY_PAST_FLOOR:-}" ]; then node "$here/agy-member.mjs" go "$AGY_PAST_FLOOR" || exit 1; fi
elif [ -n "${AGY_PAST_FLOOR:-}" ]; then
  echo "ringmaster team: AGY_PAST_FLOOR is a go for a Gemini member's allowance floor: it needs AGENT=agy" >&2; exit 2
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
else sid="$(node -e 'console.log(crypto.randomUUID())')"; fi
# fresh: a new task in a new conversation (not resumed, not WAIT, a brief given)
fresh=""; [ "${CONTINUE:-}" = 1 ] || [ "${WAIT:-}" = 1 ] || [ "$task" = - ] || fresh=1
if [ "${REPLACE:-}" = 1 ]; then node "$sessions" close "$member" --force >&2 || true; fi
node "$sessions" check "$member" "$dir" || exit 1
# Experiment E1's side (T474, core/experiments.mjs): a fresh V or L card is assigned one (kept in
# <data>/experiments/E1.json, so a resume, a new conversation or a send-back keeps it); a card already on a side is
# looked up. Three lines (experiment, side, side run), then the self-check block on a fresh launch run on check. Under a
# flock, so two launches at once count the same block; it never fails the launch.
e1_exp=""; e1_side=""; e1_ran=""; e1_block=""
if [ "$task" != - ] && [ "${WAIT:-}" != 1 ]; then
  e1_code="$(basename "$task" .md)"; e1_code="${e1_code%%-*}"
  e1_args=(launch --code "$e1_code" --tier "${tier:--}"); [ -z "$fresh" ] || e1_args+=(--fresh)
  [ -z "${SIDE:-}" ] || e1_args+=(--side "$SIDE" --why "${PICK_WHY:-}")
  if mkdir -p "$data/experiments" 2>/dev/null; then
    e1_out="$(flock -w 10 "$data/experiments/E1.lock" node "$here/experiments.mjs" "${e1_args[@]}" 8>&-)" || { e1_out=""; echo "ringmaster team: warning: E1's side wasn't read (lock busy or the call failed): $member opens with no side" >&2; }
    if [ -n "$e1_out" ]; then
      { IFS= read -r e1_exp || true; IFS= read -r e1_side || true; IFS= read -r e1_ran || true; e1_block="$(cat)"; } <<<"$e1_out"
    fi
  fi
fi
# a pool member's new task: the last task's scratch (/tmp/ringmaster/<project>/<member>/) goes, its context handoff stays
# (a tidy-up never blocks the task)
[ -z "$fresh" ] || node "$here/pool.mjs" clean-scratch "$member" >&2 || true

mkdir -p "$team"
if [ ! -d "$dir" ]; then
  if git -C "$repo" show-ref --quiet "refs/heads/$branch"; then git -C "$repo" worktree add "$dir" "$branch"
  else git -C "$repo" worktree add "$dir" -b "$branch" "$from"; fi
else
  # Git can carry edits through a successful switch, even onto a new branch.
  current="$(git -C "$dir" branch --show-current)"
  if [ "$current" != "$branch" ]; then
    dirty="$(git -C "$dir" status --porcelain --untracked-files=all)"
    if [ -n "$dirty" ]; then
      printf 'ringmaster team: refusing to switch %s from %s to %s with uncommitted changes:\n%s\n' \
        "$member" "${current:-detached HEAD}" "$branch" "$dirty" >&2
      exit 1
    fi
  fi
  # a new task in a reused worktree: the last task's ignored build output and caches go first (only from a clean
  # worktree; node_modules, .env* and the config's keepIgnored stay)
  [ -z "$fresh" ] || node "$here/pool.mjs" clean-ignored "$dir" >&2
  # A Codex question can leave the launcher's merge open. Even switching to the
  # same branch fails then. The launcher verifies the checkout and merge again.
  if [ "$agent" = codex ] && [ "${CONTINUE:-}" = 1 ] && [ "$current" = "$branch" ]; then :
  elif git -C "$repo" show-ref --quiet "refs/heads/$branch"; then git -C "$dir" switch "$branch"
  else git -C "$dir" switch -c "$branch" "$from"; fi
fi
# the base, where every worktree reads it (the repo's common config): merge refuses the branch until the base is in
# main, and the base's merge sends this member a conflict notice (merge main in, never rebase: core/notices.mjs)
if [ -n "$base" ]; then git -C "$repo" config "branch.$branch.ringmasterBase" "$base"; echo "ringmaster team: $branch stacked on $base" >&2; fi
[ -z "$install" ] || (cd "$dir" && bash -c "$install" 8>&-)
# A member's commits write its progress line and its `now` (T86, core/commit-hook.mjs): a post-commit hook in the repo's
# config (git 2.54+), shared by the worktrees and acting only in a member's.
node "$here/commit-hook.mjs" install "$repo" || echo "ringmaster team: WARNING: the commit hook wasn't installed; report.sh progress still works" >&2
# Every push is checked for private data (T306, core/pre-push.mjs): a pre-push hook in the same config, beside any
# pre-push hook of the project's own.
node "$here/pre-push.mjs" install "$repo" || echo "ringmaster team: WARNING: the push check's hook wasn't installed; the tool guard still checks a session's pushes" >&2
# A rule's words in a Knowledge document change only by an approved question (T886): a pre-commit hook in the data folder's repo.
node "$here/rule-guard.mjs" install "$repo" || echo "ringmaster team: WARNING: the rule check's hook wasn't installed; ringmaster merge and ringmaster commit still check" >&2
gv="$(git --version | grep -oE '[0-9]+\.[0-9]+' | head -1)"
if [ "${gv%%.*}" -lt 2 ] || { [ "${gv%%.*}" -eq 2 ] && [ "${gv#*.}" -lt 54 ]; }; then
  echo "ringmaster team: WARNING: git $gv runs no hooks from config (2.54+): $member's commits won't keep its now current; keep it by hand (ringmaster status); pushes are checked only by the tool guard" >&2
fi
# A new task's first inbox line, so the board, the alerts and the PM's Stop guard never read the last task's done or
# question as this one's.
if [ -n "$fresh" ]; then
  tid="$(basename "$task" .md)"; tid="${tid%%-*}"
  mkdir -p "$inbox"
  # its branch too (T433): a designer's stop on that branch before this fresh start no longer holds (core/stop-relay.mjs)
  node -e 'const [f,text,branch]=process.argv.slice(1); require("fs").appendFileSync(f, JSON.stringify({at:new Date().toISOString(),kind:"progress",text,branch})+"\n")' "$inbox/$member.jsonl" "$tid started" "$branch"
  # and its first board line (T484), "<id>: <brief title>", so its card reads Building at once: the commit hook only keeps
  # a line current, never makes one. A resume or a WAIT open leaves the line as it is. Never stops the start.
  node "$here/commit-hook.mjs" start "$member" "$task" <<<"${brief:-}" || echo "ringmaster team: WARNING: $member's board line wasn't set; set it with ringmaster status" >&2
fi

# Builds at once: Claude sessions already running in other team worktrees (core/proc.mjs claudes: "<pid>\t<cwd>"). As
# many as the designer's pool are expected (D-pool5); one past it is worth a check (T897).
builds="$(node "$here/proc.mjs" claudes 2>/dev/null | while IFS=$'\t' read -r _ cwd; do
  case "$cwd" in "$team"/*) rest="${cwd#"$team"/}"; [ "${rest%%/*}" = "$member" ] || echo "${rest%%/*}" ;; esac
done | sort -u | wc -l | tr -d ' ')"
pool="$(node "$here/pool.mjs" size 2>/dev/null)" || pool=4
if [ "$builds" -ge "$pool" ]; then
  echo "ringmaster team: WARNING: $builds team sessions are running already; $member makes $((builds + 1)), past the pool of $pool. Check with the designer before running more than the pool." >&2
fi

report="$harness/current/core/report.sh"
first=""; [ ${#read_first[@]} -gt 0 ] && first="$(printf '%s, then ' "${read_first[@]}")"
full="$project_name-$member"
intro="You are $full ($member on the board) on the $project_name team. You are in your own git worktree on branch $branch. Read ${first}$role (your role), then $task_ref"
progress="Log each finished step with $report progress \"<what>\"."
restart="Your session was restarted and this is the same conversation. Carry on with your task from where you left off and check git status first, since a tool call may have been cut off."
case "$agent" in
  claude)
    progress="$progress Only message the PM (session $pm_name) when done, blocked or with a question. Run $report done, blocked or question first."
    restart="$restart When the task is finished, report it with $report done and message the PM (session $pm_name), as your role says." ;;
  agy)
    progress="$progress Use $report done, blocked or question to notify the PM."
    restart="$restart When finished, report it with $report done." ;;
  codex)
    progress="$progress Follow the Codex worker instructions below."
    restart="$restart $progress" ;;
esac
prompt="$intro (your task). Do the task completely, following your role's rules. $progress"
# a study (T400): its brief's title or its card says study, so its prompt carries the studies index (every project's,
# this board's archived ones left out) and the line to read the related ones first; a study-less card's prompt is as it was
if [ -n "$fresh" ] && [ "$tier" != S ] && [ -n "${brief:-}" ]; then
  sid_card="$(basename "$task" .md)"; sid_card="${sid_card%%-*}"
  related="$(node "$here/previews.mjs" related "$data" "$sid_card" <<<"$brief" 2>/dev/null || true)"
  [ -z "$related" ] || prompt="$prompt

$related"
fi
# E1's check side (T474): the self-check block, on a fresh launch only; the brief file is never changed
if [ -n "$fresh" ] && [ -n "$e1_block" ]; then
  if [ "$agent" = codex ]; then
    e1_block="${e1_block/before you report done/before codex-finish}"
    e1_block="${e1_block/on your branch\'s head/in your worktree}"
  fi
  prompt="$prompt

$e1_block"
fi
# a small fix (T104): the light path
if [ "$tier" = S ]; then
  n=${#small_files[@]}; what="your small fix"; [ "$n" -gt 1 ] && what="your $n small fixes, a batch"
  small="Make one commit per fix with its code first (\"T110: …\"). Before finishing, run only the touched tests (on the PC through ringmaster heavy) and the typecheck (through ringmaster laptop), no whole suite."
  if [ "$agent" = codex ]; then
    small="Start the codex-finish subject with the card code. For a batch, ask the PM to split the fixes before editing because the harness makes one commit per finish."
  fi
  prompt="$intro ($what). This is a small fix (tier S): stay inside each fix's Touches. $small Write a short report (what changed, the files, the check results). The PM's reviewer reads the diff against each fix's Done = line. $progress"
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

# T509: the concepts the brief names (its Concepts: line), their text from the member's worktree, on a fresh start of a
# full brief (an S card's paragraph names none)
if [ -n "$fresh" ] && [ "$tier" != S ] && [ -n "${brief:-}" ]; then
  concepts="$(node "$here/concepts.mjs" brief "$repo" "$dir" <<<"$brief")" || { echo "ringmaster team: $task: its concepts couldn't be read from $dir" >&2; exit 1; }
  [ -z "$concepts" ] || prompt="$prompt

$concepts"
fi

# resumed by id, or a new conversation with the id the registry records
cont=(--session-id "$sid")
if [ "${CONTINUE:-}" = 1 ]; then
  cont=(--resume "$sid")
  prompt="$restart"
fi
# WAIT=1: open the session but take no task until the designer or pm gives one.
if [ "${WAIT:-}" = 1 ]; then
  prompt="Your session was (re)opened. Read ${first}$role. Then stop and wait: do no task work until the designer or the PM (session $pm_name) tells you to."
fi
[ -z "${PROMPT:-}" ] || prompt="$prompt

$PROMPT"

# The window runs claude through a small wrapper so an early exit shows its error instead of the
# window vanishing.
model=(); [ -n "${MODEL:-}" ] && model=(--model "$MODEL")
effort_flag=(); [ -n "${effort:-}" ] && effort_flag=(--effort "$effort")
# The team's hooks (core/settings/team-settings.json), from the harness copy so a merge to main reaches them.
settings=(); hs="$harness/current/core/settings/team-settings.json"
[ -f "$hs" ] && settings=(--settings "$hs")
# The mailbox (T101): a mod that puts the PM's replies in as the member's next prompt while it sits idle between turns.
mailbox=(); [ -d "$harness/current/mailbox" ] && mailbox=(--plugin-dir "$harness/current/mailbox")
# Lean launch (T473, E5): no MCP servers (the claude.ai connectors included) and no Claude in Chrome, so screenshots
# stop filling a member's context; members check visuals with headless captures on the PC. The mailbox (--plugin-dir)
# and the hooks (--settings) aren't MCP servers, so they still load. The PM's launch keeps Chrome. A project with
# `memberMcp: true` in its config keeps its connected tools (D-T473mcp2): only --no-chrome goes on.
lean=(--strict-mcp-config --no-chrome); [ "${member_mcp:-0}" != 1 ] || lean=(--no-chrome)
cmd=("$claude_bin" "${cont[@]}" "${model[@]}" "${effort_flag[@]}" "${settings[@]}" "${mailbox[@]}" "${lean[@]}" --name "$full" --permission-mode auto --allowedTools "${tools[@]}" -- "$prompt")
# an agy member (T235, T408): its launcher runs the turn (the allowance, the hooks, agy, the heartbeat, the conversation
# id), from the harness copy as Claude's hooks are; a resume names agy's conversation. When a card or env specifies a
# base model or effort, resolve <model>-<effort> against `agy models` first.
resolved=""
if [ "$agent" = agy ]; then
  need_resolve=""
  if [ -n "${effort:-}" ]; then
    need_resolve=1
  elif [ -n "${MODEL:-}" ]; then
    case "$(printf %s "$MODEL" | tr '[:upper:]' '[:lower:]')" in
      *-low|*-medium|*-high|*-xhigh|*-max) ;;
      *) need_resolve=1 ;;
    esac
  fi
  if [ -n "$need_resolve" ]; then
    res_args=()
    [ -n "${MODEL:-}" ] && res_args+=(--model "$MODEL")
    [ -n "${effort:-}" ] && res_args+=(--effort "$effort")
    resolved="$(node "$here/agy-member.mjs" resolve "${res_args[@]}")" || exit 2
    # (kept for the stamp: the model id agy runs)
    model=(--model "$resolved")
  fi
  acore="$harness/current/core"; [ -f "$acore/agy-member.mjs" ] || acore="$here"
  conv=(); [ "${CONTINUE:-}" = 1 ] && conv=(--conversation "$sid")
  go=(); [ -z "${AGY_PAST_FLOOR:-}" ] || go=(--past-floor "$AGY_PAST_FLOOR")
  cmd=(node "$acore/agy-member.mjs" run --name "$member" --branch "$branch" --task "$task" --core "$acore" "${conv[@]}" "${model[@]}" "${go[@]}" -- "$prompt")
fi
# a Codex member (T645): its launcher runs the turn (the limits, the hooks, codex exec, the heartbeat, the thread id)
if [ "$agent" = codex ]; then
  ccore="$harness/current/core"; [ -f "$ccore/codex-member.mjs" ] || ccore="$here"
  conv=(); [ "${CONTINUE:-}" = 1 ] && conv=(--conversation "$sid")
  ceffort=(); [ -z "${effort:-}" ] || ceffort=(--effort "$effort")
  cmd=(node "$ccore/codex-member.mjs" run --name "$member" --branch "$branch" --task "$task" --core "$ccore" "${conv[@]}" "${model[@]}" "${ceffort[@]}" -- "$prompt")
fi
wrapped=(sh -c '"$@"; code=$?; printf "\n[claude exited with %s] Press Enter to close.\n" "$code"; read _' sh "${cmd[@]}")

# Hidden (T289): a tmux session per member, when the machine says so and tmux is here
hidden=""; tserver="ringmaster-$project_name"; tsession="${full//[.:]/_}"
if [ "$(node "$here/machine.mjs" member-windows)" = hidden ]; then
  tm="${OPEN_WINDOW_TMUX:-tmux}"
  if [ "$tm" != none ] && command -v "$tm" >/dev/null 2>&1; then hidden=1
  else echo "ringmaster team: no tmux here, so $member opens in a window (ringmaster doctor installs tmux)" >&2; fi
fi
hide=(); [ -z "$hidden" ] || hide=(--tmux "$tserver" "$tsession")
where=""; [ -z "$hidden" ] || where=", hidden: tmux -L $tserver attach -t $tsession"
# (on a Mac ghostty is an app, not a command on the PATH: core/open-window opens it there, T272)
[ -n "$terminal" ] || { [ "${RINGMASTER_OS:-$(uname -s | tr '[:upper:]' '[:lower:]')}" = darwin ] || command -v ghostty >/dev/null && terminal=ghostty || terminal=xdg-terminal-exec; }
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

# The launch's stamp (T467, core/stamps.mjs): a task's start or resume, not WAIT or task "-". Its warnings go to stderr;
# it never fails the launch.
if [ "${WAIT:-}" != 1 ] && [ "$task" != - ]; then
  jstr() { local v="$1"; v="${v//\\/\\\\}"; v="${v//\"/\\\"}"; v="${v//$'\n'/\\n}"; v="${v//$'\t'/\\t}"; v="${v//$'\r'/\\r}"; printf '"%s"' "$v"; }
  srcof() { case "$1" in env) echo pm ;; card|tier|recorded|default-opus) echo "$1" ;; *) echo default ;; esac; }
  stamp_tasks=""; for t in "${given[@]}"; do stamp_tasks="$stamp_tasks${stamp_tasks:+,}$(jstr "$t")"; done
  # an E1 card: E1, its assigned side, and the side it ran when an override changed it; any other: EXPERIMENT=/SIDE= (T467)
  if [ -n "$e1_exp" ]; then stamp_exp="$e1_exp"; stamp_side="$e1_side"; stamp_ran=""; [ "$e1_ran" = "$e1_side" ] || stamp_ran="$e1_ran"
  else stamp_exp="${EXPERIMENT:-}"; stamp_side="${SIDE:-}"; stamp_ran=""; fi
  stamp_model="${resolved:-${MODEL:-}}"; stamp_resume=false; [ "${CONTINUE:-}" != 1 ] || stamp_resume=true
  stamp="{\"tasks\":[$stamp_tasks],\"branch\":$(jstr "$branch"),\"member\":$(jstr "$member"),\"agent\":$(jstr "$agent"),\"model\":$(jstr "$stamp_model"),\"modelFrom\":\"$(srcof "$model_from")\",\"effort\":$(jstr "${effort:-}"),\"effortFrom\":\"$(srcof "$effort_from")\",\"why\":$(jstr "${PICK_WHY:-}"),\"tier\":$(jstr "$tier"),\"experiment\":$(jstr "$stamp_exp"),\"side\":$(jstr "$stamp_side"),\"sideRan\":$(jstr "$stamp_ran"),\"resume\":$stamp_resume}"
  node "$here/stamps.mjs" launch "$stamp" >&2 8>&- || true
fi

if [ -n "$slot" ]; then
  # The slot (T103): its window opens only when its loop isn't running; the task goes to it as an assignment. The loop
  # calls the harness through $RINGMASTER_HARNESS/current each time, never this release's folder (a sync removes it).
  if ! node "$here/slots.mjs" open "$member"; then
    poolflag=(); [ -z "${SLOT:-}" ] && poolflag=(--pool)
    loop=(env RINGMASTER_HARNESS="$harness" bash "$here/slot.sh" "$slots" "$member" "$full" "$project" "${poolflag[@]}")
    prev="$(focused)"
    # through the one opener (core/open-window): a systemd unit with ghostty where systemd-run is, else detached; a
    # slot needs no handle of its own (its loop's state file says it is open)
    unit="ringmaster-$project_name-$member-slot-$(date +%s)"
    h="$("$here/open-window" --terminal "$terminal" --cwd "$dir" --unit "$unit" ${hide[@]+"${hide[@]}"} -- "${loop[@]}" 8>&-)"
    case "$h" in "unit "*) unit="${h#unit }" ;; *) unit="slot-$member" ;; esac
    node "$sessions" slot "$member" "$unit" "$dir" ${hide[@]+"${hide[@]}"}
    opened=1
  else
    # its loop runs but the registry may have lost it (T428: a sweep that couldn't see the loop dropped every slot):
    # registered again under its loop's unit, so the assign and remember below land
    node "$sessions" ensure-slot "$member" "$dir" ${hide[@]+"${hide[@]}"}
  fi
  # every start in a slot gets an inbox line (a fresh one has "<ID> started"), so the last task's done never ends this
  # Claude at its first Stop (core/member-notes.mjs)
  if [ -z "$fresh" ]; then
    mkdir -p "$inbox"
    node -e 'const [f,text]=process.argv.slice(1); require("fs").appendFileSync(f, JSON.stringify({at:new Date().toISOString(),kind:"progress",text})+"\n")' "$inbox/$member.jsonl" "resumed in its slot on $branch"
  fi
  node "$here/slots.mjs" assign "$member" "$dir" "$branch" "$task" "$sid" "${MODEL:-}" -- "${cmd[@]}" || exit 1
  # the conversation first, whatever fails after (T428: a failed assign under set -e skipped it for a day); an agy
  # member's launcher records its own (agy picks the id, the run's heartbeat brings it); a Claude's SessionStart hook
  # records it again as it starts (sessions.mjs started)
  [ "$agent" != claude ] || node "$sessions" remember "$member" "$sid" "$branch" "$task" || echo "ringmaster team: WARNING: $member's conversation $sid wasn't recorded; its SessionStart hook records it as it starts" >&2
  node "$sessions" assign "$member" "$branch" "$task" || echo "ringmaster team: WARNING: $member's slot wasn't given $branch in the registry (sessions assign failed); the task went to its slot all the same" >&2
  [ -z "${opened:-}" ] || [ -n "$hidden" ] || to_workspace "$full · *" "$prev"
  if [ -n "${opened:-}" ]; then if [ -n "$hidden" ]; then echo "Opened $member in $dir on $branch (its slot, opened now$where)"; else echo "Opened $member in $dir on $branch (its slot window, opened now)"; fi
  elif [ -n "$hidden" ]; then echo "Opened $member in $dir on $branch (in its slot)"
  else echo "Opened $member in $dir on $branch (in its slot window)"; fi
  exit 0
fi
# The window, through the one opener (core/open-window), so it doesn't belong to (or die with) whatever session ran this
# script. With ghostty and systemd-run it runs under a named systemd unit; without systemd-run, its command writes a pid
# file first (T271). Either is registered, so the harness can close the window when the work is done
# (core/sessions.mjs). Another terminal on a machine with systemd opens untracked, as before.
unit="ringmaster-$project_name-$member-$(date +%s)"
h="$("$here/open-window" --terminal "$terminal" --title "$full · $branch" --cwd "$dir" --unit "$unit" --pid-file "$state/windows/$unit.pid" ${hide[@]+"${hide[@]}"} -- "${wrapped[@]}")"
case "$h" in
  "unit "*) node "$sessions" add "$member" "${h#unit }" "$dir" "$branch" "$task" ${hide[@]+"${hide[@]}"} ;;
  "pid "*) node "$sessions" add "$member" "$unit" "$dir" "$branch" "$task" --pid-file "${h#pid }" ${hide[@]+"${hide[@]}"} ;;
esac
[ "$terminal" != ghostty ] || [ -n "$hidden" ] || to_workspace "$full · $branch" ""
node "$sessions" remember "$member" "$sid" "$branch" "$task"
echo "Opened $member in $dir on $branch$where"
