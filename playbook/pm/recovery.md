# Member and machine recovery

## A member looks stuck

Check the member's inbox, board status, job and PC connection before describing the problem. Quote its own progress line. At 15 minutes of unexplained silence investigate and tell the designer if it is stuck: the board shows them no alarm for a silent or stopped member, a slot, the laptop or /tmp. A running or queued heavy job, an unanswered designer item and a deliberate hold explain different waits. Park a deliberate hold with `ringmaster status --park <name> "<why>"`. Clear it with a new now or `--park <name> ""`. A closed session or permission prompt can still raise an alarm.

A waiting PC job normally accounts for silence for up to three hours. A running job uses twice the label's usual duration (the median of its last five eligible runs), at least ten minutes, or an hour for a new label. The alarm names the overlong job. Use its actual status before resuming a member. The doorbell checks deltas every ten minutes while idle. A failed check-in rings once until one succeeds. A check-in that rings shows what is new, every question or blocker still unanswered, and one `also:` line for the rest, failed PC jobs named; `ringmaster checkin` by hand shows every change since the last one, so not what a ring has already summed up: read that in the worker's inbox or branch. Let the doorbell own the timer.

- Hidden members run in tmux. Use Watch on their card; locally Open terminal or attach to the named session and detach with Ctrl-b d. An exited team tmux server can end hidden sessions. Reopen the affected member using the recorded conversation, branch and brief.
- A pool member's Claude exits after reporting done. The reusable slot stays free. If it exits without reporting done, inspect its card and worktree. A role-named member has its own registered window. Ask the designer before stopping or replacing running work.
- `ringmaster sessions list` shows the registry. `ringmaster close <name>` refuses busy sessions, prompts, shell commands, locks or dirty trees. Use force only with authorization. A pool close ends the process in the slot. `CONTINUE=1 ringmaster team <name> <branch> -` resumes the recorded conversation. Sessions outside the registry belong to their owner.
- The watchdog can close finished idle role sessions after 20 minutes. Uncommitted work keeps the window open. After merges, `ringmaster team prune --dry` lists old, clean, merged, unregistered, unused worktrees outside the pool and keep list. `team prune` removes only eligible worktrees and keeps the branches. Housekeeping goes in the log.
- The watchdog clears stale project scratch and closed sessions' temporary folders when /tmp passes 60% of quota. Above 80% after cleanup, an alarm to you names the largest holders. Start there.

## Machine time

Members run touched tests only on the designer's PC (never the whole suite: main runs it once per batch of merges, T515) using `ringmaster heavy <label> --kind suite --on pc <command>` from their worktree. It includes uncommitted changes. Use `--out <dir>` to bring back files. Browser scripts and captures use `--kind capture`, builds use build, repeats of touched tests use repeat, and benchmarks use bench. The whole server/browser job goes together to the PC. Plugin tests also go to the PC. CI is the whole-suite gate on a project with no PC route. The PM reads evidence; it never runs builds, tests or typechecks.

While the PC is up, only typechecks and lint run on the laptop through `ringmaster laptop <command>`. While the configured PC is unavailable the fallback shares that same laptop slot for heavy jobs. An unreachable PC or a job lost in transit leaves its result unknown. Check the connection before retrying. You may suggest starting the PC once that outage. Respect No or Not now until it comes back. A “Laptop pinned” alarm names the CPU users and owners.

The PC shares its ten slots across projects and CI. Default caps are three suites, two few-file runs, one repeat, four captures and four builds. A benchmark waits for the whole machine to be empty, however long that takes, and never holds the gate, so other jobs keep starting (T516); members queue it with `--later` and its numbers land on the card's thread. Only `--close-pc` (a brief's `Bench: close-pc` line, after the designer's yes) closes the PC at once. A waiting job should remain in its correct queue. The machine's pcLimits and locks control the actual capacity.

## Context warnings and restarts

Members compact at 200k and write a scratch handoff at 185k. Each new task still starts fresh. The PM compacts at finishing points; the configured initial threshold is 120k. Follow context warnings and restart prompts. At the 250k and 300k warnings update the project data folder's PM-HANDOFF.md. At 300k a handoff newer than the crossing is due immediately. Write outstanding work, approvals, reviewed heads, send-back rounds and next actions.

On a requested restart, update the handoff and reply done. The doorbell waits for the handoff turn and starts fresh. A forced restart of a PM stuck at a dialog can lose work since the last handoff. Reconcile the current board, inboxes and decisions with that handoff. The startup hook supplies the handoff on a fresh start and skips it on a Claude resume or compaction.
