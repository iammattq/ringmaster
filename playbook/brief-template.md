# <ID>: <title>

<!-- Make a brief with: ringmaster new-task <ID> <slug> "<title>" [feature…]. It copies this file and fills "Settled:"
     from the decisions ledger. `ringmaster team` refuses a brief without the Target:, Done =, Stop if: and Settled: lines.
     Work that uses Codex adds a line `Codex: <runs>, <effort>` (e.g. `Codex: 3 runs, medium`, the default) above the steps:
     members run it through `ringmaster codex <card>`, and its second run waits for the designer's pick (`ringmaster codex go`). -->

Target: <the image path or URL the result is compared against; for non-visual work, the command or test that shows it working>

Touches: <the files or folders this task will change, comma-separated (board/src/ly1/Board.tsx, core/next.mjs, test/):
`ringmaster next` holds a queued card whose Touches overlap a running card's until that one merges>

Not this: <what a wrong result looks like: the near-miss to avoid, the scope not to touch>

Done = <the check that says it's finished, in one or two lines the PM can verify; for visual work, before/after pairs of the same frames (main, then the branch's head: same size, theme, state and scroll); for a new check that can refuse work (push, merge, tool), a dry run on every project the board knows, each hit listed per project in the report (D-dryall)>

## Steps (20 minutes or less each; commit and `report.sh progress` after each)
1. <step>
2. <step>

Stop if: <when to stop and ask instead of going on, e.g. the target can't be met with this technique, or a step runs past 40 minutes>

Settled: <the designer's decisions that bind this task; don't re-ask them>
