# Add it to a project

How `ringmaster init` sets a project up, and the config keys you will reach for first.

```sh
cd ~/Projects/my-project      # the project's main checkout, a git repo
ringmaster init               # optional: --name <name>  --data <dir>  --computer <name>
```

`init` only adds files that are missing and never touches the project's own (no CLAUDE.md, AGENTS.md or `.claude/`). It writes `.ringmaster/config.json` (`name`, `dataDir` and, once this computer has a name, `computer`), a `.gitignore` for the volatile queue and board files, the decisions ledger (`decided.md`), `tasks/` for briefs, and the empty queue and board files, and registers the project in the machine config so the watchdog and the board see it. Commit `.ringmaster/config.json`, the ledger and the briefs; the queue and board files are ignored.

`--computer <name>` names this computer, once; every project set up here after that saves the name as the computer it runs on. Commit `.ringmaster/config.json` and push it, and `init` in the same repo on another computer stops and says "already runs on laptop", so the project doesn't get a second board and a second PM by accident. `init --anyway` goes on. Anyone with the repo can read the name, so pick a plain one: names on your network are refused, and so is one word of them, and no address is saved. A clone made before that commit says nothing, and neither do two computers with the same name.

A repo can bring commands that Ringmaster would run: `suite` or `extraWatch` in its config, or a check in its queue. The first time you set one up on a computer, `init` lists them, changes nothing, and prints the command that goes on (`--agree <code>`). Read them first. It asks once: commands that a later pull brings aren't shown.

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
