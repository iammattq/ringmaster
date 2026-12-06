# Add it to a project

How `ringmaster init` sets a project up, and the config keys you will reach for first.

```sh
cd ~/Projects/my-project      # the project's main checkout, a git repo
ringmaster init               # optional: --name <name>  --data <dir>
```

`init` only adds files that are missing and never touches the project's own (no CLAUDE.md, AGENTS.md or `.claude/`). It writes `.ringmaster/config.json` (`name` and `dataDir`), a `.gitignore` for the volatile queue and board files, the decisions ledger (`decided.md`), `tasks/` for briefs, and the empty queue and board files, and registers the project in the machine config so the watchdog and the board see it. Commit `.ringmaster/config.json`, the ledger and the briefs; the queue and board files are ignored.

Everything else is optional config added to `.ringmaster/config.json` as the project needs it. The ones you will reach for first:

| Key | What it does |
|---|---|
| `install` | A command run in a member's worktree before its window opens, e.g. `pnpm install --frozen-lockfile --silent`. |
| `readFirst` | Files every member reads before its role, e.g. `["AGENTS.md"]`. |
| `pool` | How many pool members (`eng1…eng<pool>`) there are, 1 to 10, default 4. |
| `suite` | The whole test suite, run on main after small merges. Default `pnpm test`. |
| `allowedTools` | Extra tools members may use without asking. |
| `memberMcp` | `true` keeps the project's MCP servers in members' sessions (Chrome stays off). Off unless set. |
| `heavy` | The optional PC route (only with a second machine): `{"pc": "<ssh host>", "repo": "<name>", "install": "<command>"}`. |
| `environments` | Local and live URLs shown in the board's header. |
| `deploy` | The command that ships a tagged release (the board's Deploy button asks first; the PM runs it). |

All keys, for the project and for the machine file, with defaults, are in [`playbook/CONFIG.md`](../playbook/CONFIG.md).
