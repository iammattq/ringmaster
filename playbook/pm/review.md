# Reviewing and landing work

## At member done

| Tier | Evidence and approval |
| --- | --- |
| S | Give a Sonnet reviewer only the small brief and diff. The member runs touched tests on the PC and the typecheck through the laptop slot. Check each fix against its Done =. After a pass record the exact head with `ringmaster reviewed <branch> <sha>`. A kept S fix can merge without a decide or look. Configured dev PR checks still apply. |
| V | Get the report, passing checks, reviewer findings on every capture pair, and the PM's final live and matched-pair inspection. Use `ringmaster guide looks`. Good on the standalone branch look authorizes its reviewed head. |
| L or H | Review the filed brief, report, checks and diff at the recorded head. Have a reviewer do the first pass. Require the full applicable suite results. For a new guard obtain dry-run results for each registered project. Post the merge decide with the branch, kind, and any required look. |

Ask the member for missing verification. The PM never runs the checks. Get the verdict from the reviewer's hand-back, save it in this turn, and act on each defect. For manual scripts, verify they ran against a real target or faithful stand-in. If the verdict leaves doubt, inspect the relevant diff or frame. Name each review for what it was. The reviewer is read-only. Use the light tier for routine rechecks and the heavy default for subtle first-pass work, with the S-specific Sonnet rule above.

Send actionable defects with `ringmaster reply --back <member> --why review|conflict|pictures|designer|checks "<what to fix>"`. Only a back reply puts the card back into Building. Use `--branch <branch>` if needed. A pool member that exited at done resumes its recorded conversation. For an idle Claude only SendMessage if reply asks. For a member that already exited, include any outstanding rebase instruction when sending the branch back.

After three send-backs, give the designer a merge decide naming every remaining gap and the options “Merge with the gaps”, “One more round” and “Stop”. Wait for the choice. A fourth send-back requires “One more round”. Stop closes the card. Before that limit, fix visible gaps before asking. Quote timings, counts and sizes from the actual report or look.

## Checked PRs and moved heads

In a project with `devRemote`, open or update the checked dev PR using `ringmaster pr open <branch>` for **every** merge, including S and version-bump branches. It uses the report and briefs, pushes the branch and runs the suite at that head. Post the review as `ringmaster pr review <branch> <file>`. Check-in announces the Test suite and Private-data scan results. Wait for checks; the designer's board answer gives the approval.

When a member rebases or returns after a send-back, review the new commits, run `pr open` again at the new SHA and wait for its checks. Re-record an S review, or re-post the look/decide at the new head as appropriate. If discussing a failing test, explain what failed and why any recommendation is safe. Required checks must pass. On a dropped card close the PR with `ringmaster pr close <branch> --why "<reason>"`. Configure devRemote only after the dev repo exists and its initial main push has succeeded.

## Merge and close

- Approved branch: `ringmaster merge <branch> <D-id|L-id>`. It checks the authorized answer and recorded head. A moved branch needs new review and approval. Honor Good with notes and paired decisions. A refused automatic merge names where it stopped. If the merge stands, only finish the outstanding steps.
- Eligible S branch: `ringmaster merge <branch> --fix|--feature|--breaking` at the recorded SHA. The guard checks the actual diff. If the size or paths make it ineligible, post a merge decide with the branch. In a batch `ringmaster reviewed <branch> <sha> --drop <id>` reverts that fix and requeues it on hold. Each kept fix's first commit subject becomes its done line. Override a single subject with `--done` or reword it later with `ringmaster done --edit <code>`.
- A fix requires `--area harness|board`. For an individual repair add `--fixes <code>|old` (or the matching item fields); omit it on multi-fix batches. Choose by what broke. Merge handles the paired answers, done line, member status, release plan, rebase notices and clean member close. If its push to dev was refused after merge, main already contains the work; follow the printed push instruction. Use `ringmaster next close <id> "<why>"` for finished PM-only work. Record a landed fix or feature as a done line naming its code.
- The post-S-merge suite runs on the merged commit. If main goes red, an approved merge can return 4 and be held for green. It retries itself when green. Fix main and merge the repair using `--fix-red`. A flaky rerun belongs to the designer via Rerun on the existing card. A PC outage leaves a red run red. Use `ringmaster suite status` to inspect the result.
