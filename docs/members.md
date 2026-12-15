# The members and the pool

What a member is, how the pool works, and how members keep their context.

Each member works on one task in its own branch and Git worktree under `teamDir` (default `../<project>-team/<name>`). The role defaults to `playbook/MEMBER.md` unless configured in `roles`. The PM reviews the report and diff and owns the merge.

Configure the PM and worker separately. A card's explicit agent takes precedence over the project's `workerHarness` for new work. Matching the PM selects Gemini for an Antigravity PM and Claude for a Claude or Codex PM. Choose Codex explicitly on a card or as the worker default to delegate to it. An existing conversation keeps its recorded harness across default changes.

- Claude and Gemini commit their changes, run touched tests on the PC and use the laptop slot for applicable local checks. They file the report in the tasks repository and run `report.sh done`. Claude also messages the PM. Gemini uses the inbox.
- Codex and Gemini require pool slots and run one conversation turn at a time. Use `ringmaster reply` to answer an open question and `ringmaster reply --back` to return completed work for revision.
- Codex requests PC jobs through the launcher. The result comes back to the same thread. The worker reports unavailable laptop checks and submits the message, paths and report with `codex-finish`. The launcher validates and commits the changes and report and files completion. A delegated worker does not spend the separate `ringmaster codex <card>` exploration budget.

## If Codex is unavailable

Ringmaster never silently switches the card to another worker. A launch refusal or failed run gives the PM a reason. A reported exhausted limit blocks starts until reset. An unreadable limit alone does not block a run. Check the member's inbox, branch and worktree before retrying. Resolve the installation, login or availability issue. If a thread exists with an open blocker, answer with `ringmaster reply <member> "<instructions>"`. If no thread started, launch the card again once available. Moving work to another harness requires an explicit fresh assignment and preserving any unfinished changes first.

## Pool

The **pool** is `eng1…eng<pool>`. `ringmaster team auto` picks the lowest free one. Each pool member has one terminal window that stays open and reads "`<project>-<name> · free`" between tasks; each task starts a new conversation, so nothing carries over except a short handoff note. Claude exits after reporting done. Headless workers exit between runs. Members outside the pool (named by role) get one window per task, and `ringmaster team prune` removes merged, clean worktrees of those.

Members compact their context at 200k tokens, and are asked at 185k to write a handoff first. A small fix (tier S) takes a paragraph instead of a brief and defaults to a lighter Claude model on Claude; up to four small fixes that touch the same files go to one member as a batch.
