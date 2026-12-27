# A day with it

Starting the PM, the board, giving the PM work, merging and releases, in full. The board's screenshots are in the [README](../README.md).

**Start the PM** in the project's main checkout:

```sh
ringmaster pm            # extra arguments go to claude: ringmaster pm --continue
```

This syncs the harness (without waiting for the board page), then starts Claude Code in auto mode with the PM's rules (`playbook/PM.md`), its hooks, a read-only `reviewer` sub-agent and the doorbell plugin that rings the PM when you answer something. The PM's session is named `pm-<project>`.

**Open the board** at http://localhost:4777. It shows every registered project: what each member is doing now, what is queued next, what landed, and the three kinds of thing that need you:

- **decide**: a question whose answer changes what gets built, with the PM's recommendation and options;
- **look**: something to open and see (a preview, a screenshot, before and after side by side), answered Good or Needs work;
- **run**: something only you can do on your own machine (a login, a token), with the commands and what the PM already checked.

**Give the PM work** by telling it, or by putting a card on the board (Ideas for what isn't decided yet, Queued for approved work). The PM proposes the task and waits for your go; it never starts work from its own ideas. It then queues a card (`ringmaster next add`), writes a brief (`ringmaster new-task`, which refuses a brief without a `Target:`, `Done =` and `Stop if:`) and opens a member:

```sh
ringmaster team auto feature/t12-login .ringmaster/tasks/T12-login.md
```

**Members** ([the members and the pool](members.md)) work in the background and report through their inbox, which shows on their card. You answer on the board; your answer rings the PM, which acts on it. Routine answers don't wake it: "Merge" on a merge decide, or "Good" on a look with a branch, runs `ringmaster merge <branch> <id>` itself (guard, git merge, answer, done line, board update, sync), and the PM hears about it in its next turn's digest.

**Releases**: the PM plans versions in `releases.json` as work lands. The next release stays open, whatever its size, until you press **Release…** in the details of the Flow map's Release station; that is your go, and the PM tags it. Deploy works the same way for a project with a `deploy` command.

You can talk to the PM in its terminal, but its rules push anything that needs you onto the board, so the terminal mostly says what happened.
