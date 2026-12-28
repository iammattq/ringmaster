# <ID>: <title>

<!-- Make a brief with: ringmaster new-task <ID> <slug> "<title>" [feature…]. It copies this file and fills "Settled:"
     from the decisions ledger. `ringmaster team` refuses a brief without the Target:, Done =, Stop if: and Settled: lines.
     A delegated Codex worker follows its launch instructions. Only a separate budgeted call by a member adds a line `Codex: <runs>, <effort>` (e.g. `Codex: 3 runs, medium`, the default) above the steps:
     members run it through `ringmaster codex <card>`, and its second run waits for the designer's pick (`ringmaster codex go`).
     Image work (T420, D-imgproc) adds one line per reference the designer gave, naming what it controls:
       Image reference: <path> — controls <roles>      (e.g. "— controls brushwork, flowing edges, how light follows form")
     ringmaster codex then attaches it to every run, and the card's looks show it beside the result. Only the designer
     drops one: `Image dropped: <path> — <their decision id>`. Pilot one representative asset to the designer's Good
     before the rest of a set: make step 1 that one picture. Put the designer's words in the brief as they wrote them,
     not a checklist that rewrites them.
     Work the designer judges by ear or by eye (a sound, a look, a feel; T437) adds a line `Judged: by ear` or
     `Judged: by eye`, and its Done = is "the page is published, the PM opened it, and every option plays (or shows)",
     not an instrument bar: the designer is the instrument, so a tolerance they never gave ("within 50 ms") buys review
     rounds that never reach their ears. A number in that Done = comes from the designer's own words, quoted in Target:
     or on a `Designer:` line; `ringmaster team` warns about any other.
     Work that touches a concept (T509) names it on a line `Concepts: knowledge/<slug>.md, …` (at most three; `ringmaster
     team` refuses a fourth or one not saved yet): the member gets its text, keeps it true on the branch, the look shows
     its diff and the merge writes its Changes line.
     A project with no typecheck gets "Typecheck: none in this repo" above Settled: from new-task (T371). -->

Target: <the image path or URL the result is compared against; for non-visual work, the command or test that shows it working>

Tier: <small (a small fix), visual (anything the designer will see), logic, or harness (the harness itself): the card starts by itself once this line is filled in>

Captures: 24

Touches: <the files or folders this task will change, comma-separated (board/src/ly1/Board.tsx, core/next.mjs, test/):
a harness path here puts the card on the harness line; sharing files with another card holds nothing>

Not this: <what a wrong result looks like: the near-miss to avoid, the scope not to touch>

Watch: <the number this change should lower, one or two signals from core/metrics-events.mjs WATCH_SIGNALS (refused <rule>, back <why>, check minutes, rerun-pass, repair harness, incident <type>, answered minutes); a harness or logic brief has one (D-T374), and a week after the merge Ringmaster compares it per merged card, the week before against the week after>

Done = <the check that says it's finished, in one or two lines the PM can verify; tests: the touched test files on the PC, never the whole suite (main runs it once per batch of merges, T515); for visual work, before/after pairs of the same frames (main, then the branch's head: same size, theme, state and scroll); for a new check that can refuse work (push, merge, tool), a dry run on every project the board knows, with a table per project in the report: checked, would refuse, false refusals (D-dryall). `ringmaster team` refuses a brief whose Touches names a check file (core/merge.mjs, core/tool-guard.mjs, core/pm-guard.mjs, core/heavy.mjs, core/pre-push.mjs, core/private-check.mjs, core/settings/, or the config's `checkFiles`) without that, unless it has a line `Dry run: not needed: <why>` (the change adds no refusal)>

## Steps (20 minutes or less each, Claude workers commit after each step, others log progress using their worker procedure)
1. <step>
2. <step>

<More than 5 steps: split the card. A port or removal (port, move, remove, delete, replace) keeps the next line; any other card drops it>
After each step, run the touched tests and note the red count (failing files) beside the step before's.

Report: `<tasks folder>/reports/<ID>.md`. For a Codex worker the harness writes and commits the report supplied in `codex-finish`. Other workers commit it in the repo that holds the tasks folder (ringmaster: `private/tasks/reports/<ID>.md`, on the private repo's main), the `.md` only; the `reports/<ID>/` media folder is git-ignored.

Stop if: <when to stop and ask instead of going on, e.g. the target can't be met with this technique, or a step runs past 40 minutes; for a port or removal: the red count jumps after a step>

Settled: <the designer's decisions that bind this task; don't re-ask them>
