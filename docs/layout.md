# Layout of the repo

Where things live in this repository.

- `bin/ringmaster`: the CLI (install, init, pm, team, sync, watchdog and the PM's helpers).
- `core/`: the scripts the hooks and the CLI run; `core/board/` the board server; `core/settings/` the hooks' settings; `core/types.d.ts` the shapes of the data files; `core/eval/` the eval runner.
- `board/`: the board's web page (React, built with Vite into `board/dist`, served by `ringmaster board`).
- `playbook/`: the PM's and members' rules, the brief template, the reviewer agent, and `CONFIG.md`.
- `doorbell/`, `mailbox/`: the two Claude Code plugins the PM (the bell that wakes it on your answers) and members (the mailbox that delivers the PM's replies) load.
- `systemd/`: the watchdog timer and the board and previews services.
- `eval/`: frozen cards the eval re-runs as a test of the harness.
- `test/`: `pnpm install` in the clone, then `pnpm test` (vitest), against scratch projects.

The hooks run from a copy, `~/.local/share/ringmaster/current`, which `ringmaster sync` brings up to this repo's `main`.
