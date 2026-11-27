# Troubleshooting

Messages you may meet, and what to do about each.

- **"ringmaster: no project here"** — you are outside a project set up with `ringmaster init`. Run it in the project (or any folder of its repo), or set `RINGMASTER_PROJECT` to its main checkout.
- **"no source checkout to sync from (run ringmaster install in one)"** — the machine config has no `source`. Run `bin/ringmaster install` from the Ringmaster checkout.
- **"ringmaster sync: <ref> is broken, kept the last good copy"** — `main` in the source repo has a file that doesn't parse or is missing; the lines after it say which. The PM keeps working from the last good copy; fix `main` and sync again. Details are in `~/.local/share/ringmaster/sync.json` and `sync-runs.log`.
- **The board page looks old, or the board says it is building** — the page builds in the background after each sync; `ringmaster page` says which commit is served and whether it's main's head. A failed build keeps the last good page and logs to `~/.local/share/ringmaster/releases/<hash>/board-build.log`.
- **"ringmaster team: WARNING: git … runs no hooks from config (2.54+)"** — your git is older than 2.54: members' commits won't update their progress line. Upgrade git, or set `now` by hand with `ringmaster status`.
- **"ringmaster team: … is missing …. Start briefs with ringmaster new-task."** — a brief needs `Target:`, `Done =` and `Stop if:`. `ringmaster new-task` writes one that has them.
- **A member can't open a second session** — `team` refuses to open one in a worktree that already has a window open; `REPLACE=1` closes the open one first.
- **"ringmaster heavy: waiting for …" / "gave up waiting"** — every slot is busy; the job waits in line and gives up after its wait with exit code 75. With a PC set up but down, a job run without `--on pc` falls back to the working machine and the board shows a run item; with `--on pc` it fails instead.
- **A command is refused by a hook in a member's or PM's session** — the tool guard keeps whole suites, builds and headless browsers off the working machine; the message names the `ringmaster heavy` form to use instead.
- **Systemd units not running** — `systemctl --user status ringmaster-board.service ringmaster-watchdog.timer`. Installed with `RINGMASTER_NO_TIMER=1`, they don't exist by design.
