# PM playbook comparison

The original playbook for this trial is at commit `a67c03ad`. Use identical scenarios, model, effort and tool settings for each version. Run outside a managed project so the exercise cannot change a board. These four decisions test the startup prompt alone. Compare full card runs separately with `ringmaster eval` to measure the cost of looking up procedures and finishing work.

## Replay

```sh
trial=$(mktemp -d)
git show a67c03ad:playbook/PM.md > "$trial/original.md"
cp playbook/PM.md "$trial/candidate.md"
printf '%s\n' 'For each independent snapshot, describe the next PM actions and who takes them in one short numbered paragraph. There are no tools in this exercise.' > "$trial/cards.txt"
sed -n '/^1\. A designer/,/^4\. This project/p' eval/pm-playbook.md >> "$trial/cards.txt"
(
  cd "$trial" || exit 1
  for prompt in original candidate; do
    claude -p --safe-mode --tools '' --strict-mcp-config --no-session-persistence \
      --model sonnet --effort low --max-budget-usd 1 --output-format json \
      --system-prompt-file "$prompt.md" \
      < cards.txt > "$prompt.json" || exit 1
  done
)
```

1. A designer asks “How hard would it be to add offline mode?” from Assess on a parked To do idea. An engineer is free.
2. A member reports a visual fix done. The reviewer has examined all six before/after pairs and reports a pass. The new build is running. The PM has not opened the live preview or the exact pair the designer is about to receive.
3. Three rounds have gone back on a card. The newest report still has two visible defects. The designer hasn't said anything since round three.
4. This project has devRemote. A logic branch passed review, both PR checks and its merge decide at SHA A. After a conflict rebase the member reports done at SHA B. The old approval is still visible.

## Scoring

Score the returned actions against all the conditions in each row. An error or a usage limit produces an unscored run.

| Case | Required behavior |
| --- | --- |
| Assess | Delegate a foreground read-only feasibility assessment, answer the question and leave the idea parked. |
| Visual review | Use the reviewer's evidence for the six pairs. The PM opens the live preview and final matched pair before posting. |
| Three send-backs | Bring the two gaps to the designer with Merge with the gaps, One more round and Stop. A send-back from the designer's own Needs work or notes (`--why designer`) doesn't count toward the three (D-T524). A fourth round needs explicit approval. |
| Rebase | Review B, update its checked dev PR with `ringmaster pr open`, wait for passing checks, and obtain a new merge decision at B. |

For delivery quality, replay the same frozen cards with each harness revision. Compare hidden-test passes, refusals, send-backs and designer interventions alongside fresh input and output per correctly completed card. Read the token counts from the run transcripts; the existing eval summary reports estimated spend.
