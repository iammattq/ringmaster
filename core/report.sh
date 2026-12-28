#!/usr/bin/env bash
# A team member's line for the PM's inbox. Appends {at, kind, text, hash?} to inbox/<name>.jsonl in the project's data
# folder (the main checkout's, whichever worktree this runs in), one file per member, never committed. The board shows
# each member's latest line; the PM reads the file when it checks in.
#
#   report.sh progress "<text>"   a step done: written, nobody is messaged
#   report.sh done "<text>"       the task is finished (adds the head commit; the line to send names the unheld queued cards;
#                                 keeps the task's stats: core/stats.mjs). Refused when the card's report has no filled
#                                 `## Self-review` section (T512, core/self-review.mjs)
#   report.sh blocked "<text>"    can't go on without someone else
#   report.sh question "<text>"   needs an answer
#   report.sh rebased "<text>"    merged main in after the harness's notice, checks green (T85, T519: never a rebase): nobody is
#                                 messaged (the PM's check-in shows it; the board reads it as a done)
#
# Only done, blocked and question also go to the PM as a message: this script says so, and you send it with SendMessage.
# blocked and question also ring the PM: a `member` line in the project's bell.jsonl, where the board writes its own
# (core/board/actions.mjs, bellFile), which the doorbell turns into a prompt. The PM answers with `ringmaster reply`.
# The name is the worktree's folder (<team folder>/<name>), else the pool slot's (RINGMASTER_SLOT); REPORT_NAME overrides it.
set -euo pipefail
kind="${1:-}"; shift || true; text="$*"
case "$kind" in progress|done|blocked|question|rebased) ;; *) echo "usage: report.sh progress|done|blocked|question|rebased <text>" >&2; exit 2 ;; esac
[ -n "$text" ] || { echo "report.sh: say what happened" >&2; exit 2; }
here="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
top="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
vars="$(node "$here/env.mjs")" || { echo "report.sh: no project here (set RINGMASTER_PROJECT)" >&2; exit 2; }
eval "$vars"
# the member: REPORT_NAME, else the folder of this worktree of the project (not its main checkout), else the pool slot
# this session holds (RINGMASTER_SLOT), its worktree standing in for this one. Never another checkout's folder: a member
# that ran it from the private repo wrote inbox/private.jsonl, which no member's message covers, so its done rang the PM
# again (T362)
common() { git -C "$1" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true; }
real() { (cd "$1" 2>/dev/null && pwd -P) || echo "$1"; }
mine="$(common "$top")"
if [ -n "${REPORT_NAME:-}" ]; then name="$REPORT_NAME"
elif [ -n "$mine" ] && [ "$mine" = "$(common "$project")" ] && [ "$(real "$top")" != "$(real "$project")" ]; then name="$(basename "$top")"
elif [ -n "${RINGMASTER_SLOT:-}" ]; then name="$RINGMASTER_SLOT"; [ -d "$team/$name" ] && top="$team/$name"
else echo "report.sh: run it from your worktree ($team/<name>), not $top" >&2; exit 2; fi
# done: the head commit, and the branch (a send-back resumes the conversation recorded for it, core/reply.mjs);
# question and blocked from an agy member: the branch too (a plain reply resumes one only on the branch it asked on, T235)
hash=""; br=""; [ "$kind" = done ] && hash="$(git -C "$top" rev-parse --short=8 HEAD 2>/dev/null || true)"
case "$kind" in done) br="$(git -C "$top" branch --show-current 2>/dev/null || true)" ;;
  question|blocked) [ -n "${RINGMASTER_AGY_NAME:-}${RINGMASTER_CODEX_NAME:-}" ] && br="$(git -C "$top" branch --show-current 2>/dev/null || true)" ;; esac
# done: refused, nothing written, when the card's report has no filled `## Self-review` (T512, core/self-review.mjs);
# S cards, batches and paragraph briefs go through
[ "$kind" = done ] && { RINGMASTER_PROJECT="$project" node "$here/self-review.mjs" done "$br" "$text" "$top" || exit 1; }
mkdir -p "$inbox"
node -e 'const [f,kind,text,hash,branch]=process.argv.slice(1); const l={at:new Date().toISOString(),kind,text}; if(hash) l.hash=hash; if(branch) l.branch=branch; if(kind==="blocked" && process.env.RINGMASTER_CODEX_REFUSED==="1") l.launchRefused=true; require("fs").appendFileSync(f, JSON.stringify(l)+"\n")' \
  "$inbox/$name.jsonl" "$kind" "$text" "$hash" "$br"
# on done, the queued cards nobody has held, so the PM triages them as it hears (D275)
queued=""; [ "$kind" = done ] && queued="$(node -e 'let l=[]; try { l=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")) } catch {} const w=(Array.isArray(l)?l:[]).filter(x=>!x.hold); if (w.length) process.stdout.write(` · ${w.length} card${w.length===1?"":"s"} queued: ${w.map(x=>x.id ?? JSON.stringify(x.text)).join(", ")}`)' "$data/next.json")"
# done: what the member's Claude started (its Bash-tool shells, but the one running this) is stopped and logged (T117);
# never fails the report
[ "$kind" = done ] && { RINGMASTER_PROJECT="$project" node "$here/sessions.mjs" shells "$name" --why "reported done" --done 2>&1 || true; }
# done: the task's time, tokens and cost, once, into <data>/stats/<ID>.json (core/stats.mjs). Never fails the report,
# but a failure is printed on one line, never swallowed (T177: it stopped silently for a day and a half)
if [ "$kind" = done ]; then
  st=0; sout="$(node "$here/stats.mjs" done "$name" "$text" 2>&1)" || st=$?
  if [ "$st" -eq 0 ]; then printf '%s\n' "$sout"
  else echo "stats: FAILED, none kept: $(printf '%s\n' "$sout" | awk 'NF && !f { f = $0 } /Error/ && !e { e = $0 } END { print substr(e ? e : f, 1, 200) }') (the report went through; tell the PM)"; fi
fi
if [ "$kind" = blocked ] || [ "$kind" = question ]; then
  node --input-type=module -e '
    const [core, project, who, said, text] = process.argv.slice(1);
    const fs = await import("node:fs"), path = await import("node:path");
    const { projectPaths } = await import(core + "/paths.mjs");
    const { bellFile, BELL_VERSION } = await import(core + "/board/actions.mjs");
    const f = bellFile(projectPaths(project));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, JSON.stringify({ v: BELL_VERSION, at: new Date().toISOString(), kind: "member", who, said, text }) + "\n");
  ' "$here" "$project" "$name" "$kind" "$text"
fi
# done: the card's review starts by itself (core/card-review.mjs); one that can't from here (a sandbox) is the watchdog's
reviewing=""
if [ "$kind" = done ] && [ -n "$br" ]; then
  r="$(cd "$project" && RINGMASTER_PROJECT="$project" node "$here/card-review.mjs" _start "$br" 2>&1)" || true
  echo "$r"; case "$r" in *"started by itself"*) reviewing=" (its review has started by itself: nothing to do for it until you are rung)" ;; *"didn't start: "*) reviewing=" (${r##*$'\n'})" ;; esac
fi
if [ "$kind" = progress ]; then echo "Noted in $name's inbox. Don't message the PM for progress."
elif [ "$kind" = rebased ]; then echo "Noted in $name's inbox. Don't message the PM: its check-in shows the merge of main."
else echo "Noted. Now send the PM one line with SendMessage: ${hash:+$hash }$(git -C "$top" branch --show-current 2>/dev/null): $text$reviewing$queued"; fi
# Codex can't send that follow-up. After a successful done (including a correction), ask for
# the same idle check-in as the PR watcher. The inbox holds every finish even if kicks coalesce
# or the write fails and the periodic check-in has to pick it up.
if [ "$kind" = done ] && [ -n "${RINGMASTER_CODEX_NAME:-}" ]; then
  RINGMASTER_PROJECT="$project" node --input-type=module -e '
    const [core, name] = process.argv.slice(1);
    const { KICK } = await import(core + "/pr.mjs");
    const { writeJson } = await import(core + "/queue-lib.mjs");
    writeJson(KICK(), { at: new Date().toISOString(), why: name + " reported done" });
  ' "$here" "$name" || echo "report.sh: check-in request failed, done is in the inbox" >&2
fi
