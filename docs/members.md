# The members and the pool

What a member is, how the pool works, and how members keep their context.

A member is another Claude Code session working one task: its own branch, its own git worktree under `teamDir` (default `../<project>-team/<name>`), its own window, and a role file (`playbook/MEMBER.md` unless `roles` says otherwise). It commits as it goes, runs the typecheck and the tests its change touches, writes a report on its branch, and reports done. It never merges or pushes; the PM reviews the report and the diff and merges.

The **pool** is `eng1…eng<pool>`. `ringmaster team auto` picks the lowest free one. Each pool member has one terminal window that stays open and reads "`<project>-<name> · free`" between tasks; each task starts a new conversation, so nothing carries over except a short handoff note. When the task's done is reported, the member's Claude exits. Members outside the pool (named by role) get one window per task, and `ringmaster team prune` removes merged, clean worktrees of those.

Members compact their context at 200k tokens, and are asked at 185k to write a handoff first. A small fix (tier S) takes a paragraph instead of a brief and opens on a lighter model; up to four small fixes that touch the same files go to one member as a batch.
