# Ringmaster

<p align="center"><img src="docs/images/launch.gif" alt="The Ringmaster word mark; the ring's three dashes ride in as a line, loop into the ring and ride out again" width="720"></p>
<p align="center"><em>The board's launch loop, which plays while it connects.</em></p>

Ringmaster is a harness for running a software project with one Claude Code **PM** session and a team of **member** sessions, steered by a human, the **designer**, through a web board of decisions, looks and commands. The PM turns the designer's instructions into briefs, starts members, reviews their work and keeps the board true; the PM is held to its rules by hooks. Members each work on one task at a time in their own git worktree and visible terminal window, report through an inbox, and never merge: the PM does, on the designer's word. The designer's attention is treated as the scarce resource, so the board shows only what needs them: questions to decide, things to look at, things only they can do.

It grew out of running a team of Claude sessions on a game, where the hard part turned out not to be the code but keeping the designer's decisions, the work in flight and the review loop straight. Ringmaster is that bookkeeping, made into hooks, scripts and a board.

It is built around Claude Code, Linux and a Hyprland-style desktop (see below), and it is one person's working tool: expect rough edges, and read `playbook/PM.md` to see what the PM is actually told to do.

## What it needs

| Needs | Why |
|---|---|
| Linux with **systemd user units** | `ringmaster install` installs a watchdog timer (every 5 minutes), the board server and the previews server as user services. `RINGMASTER_NO_TIMER=1` skips them; you then run `ringmaster board` and `ringmaster watchdog` yourself. |
| **Claude Code** (`claude` on PATH) | The PM and the members are Claude Code sessions. `ringmaster pm` runs `claude` with the PM's rules, hooks and a reviewer sub-agent. |
| **node** | Everything in `core/` is node ESM. There is no `engines` pin; the project is developed on node 24. |
| **pnpm** | `ringmaster install` installs the harness's one runtime dependency (`web-push`) and builds the board page with it. The systemd units get the PATH of the node and pnpm that ran `install`. |
| **git 2.54 or newer** | Members' progress lines come from a post-commit hook that `ringmaster team` installs as a git *config* hook, which only git 2.54+ runs. Older git still works; `ringmaster team` warns and the PM sets members' `now` by hand. |
| `bash`, `flock`, `python3` | The CLI and `team.sh` are bash; `flock` serialises merges and heavy jobs; `python3` reads `hyprctl` output in the launcher. |
| A terminal: **ghostty** or **xdg-terminal-exec** | Members open in their own windows. Set the machine config's `terminal` for anything else (a program that takes the command to run). |
| Optional: **Hyprland** (`hyprctl`) | Lets `workspace` in the machine config put members' windows on a workspace of their own so your desktop stays clear. Without it, windows open where they open. |
| Optional: **a second machine over SSH** (the "PC") | Not needed: by default everything runs on one machine. With one, whole test suites, builds and headless browsers run there instead (see "Heavy jobs"). |
| Optional: **Tailscale** (recommended for anything remote) | Reaching the PC and opening the board and previews from a phone (see "Connecting remotely"). |
| Optional: **tmux**, **Codex**, **Antigravity (`agy`)** | tmux only for `ringmaster eval`; Codex for `ringmaster codex`; `agy` for members started with `AGENT=agy`. |

## Install

```sh
git clone <this repo> ~/Projects/ringmaster
~/Projects/ringmaster/bin/ringmaster install
```

Run it from a checkout of this repo (it refuses otherwise). It:

- records the checkout as the harness's **source** (`source` in `~/.config/ringmaster/config.json`);
- copies the checkout's `main` into `~/.local/share/ringmaster/releases/<hash>` and points `~/.local/share/ringmaster/current` at it. Hooks and scripts always run from that copy, never from your working tree; a `main` that doesn't parse keeps the last good copy;
- builds the board page in the background (here with pnpm, or on the PC if you have set one up);
- installs and starts three systemd user units in `~/.config/systemd/user/`: `ringmaster-watchdog.timer` (runs `ringmaster sync` then `ringmaster watchdog` every 5 minutes), `ringmaster-board.service` and `ringmaster-previews.service`;
- links `~/.local/bin/ringmaster` to the current copy. Make sure `~/.local/bin` is on your PATH.

The board is then at **http://localhost:4777** (machine config `port` to change it; the server listens on localhost only).

`ringmaster sync` brings the installed copy up to the source's `main`. The PM's start and the watchdog timer both run it, so merging to this repo's `main` is how Ringmaster itself updates. `ringmaster doctor` says which version the harness, the board, each open page and each PM's doorbell are running.

## Add it to a project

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
| `heavy` | The optional PC route (only with a second machine): `{"pc": "<ssh host>", "repo": "<name>", "install": "<command>"}`. |
| `environments` | Local and live URLs shown in the board's header. |
| `deploy` | The command that ships a tagged release (the board's Deploy button asks first; the PM runs it). |

All keys, for the project and for the machine file, with defaults, are in [`playbook/CONFIG.md`](playbook/CONFIG.md).

## A day with it

**Start the PM** in the project's main checkout:

```sh
ringmaster pm            # extra arguments go to claude: ringmaster pm --continue
```

This syncs the harness (without waiting for the board page), then starts Claude Code in auto mode with the PM's rules (`playbook/PM.md`), its hooks, a read-only `reviewer` sub-agent and the doorbell plugin that rings the PM when you answer something. The PM's session is named `pm-<project>`.

**Open the board** at http://localhost:4777. It shows every registered project: what each member is doing now, what is queued next, what landed, and the three kinds of thing that need you:

- **decide**: a question whose answer changes what gets built, with the PM's recommendation and options;
- **look**: something to open and see (a preview, a screenshot, before and after side by side), answered Good or Needs work;
- **run**: something only you can do on your own machine (a login, a token), with the commands and what the PM already checked.

![The board for a sample project: Your work along the top, then Ideas, Queued and In progress](docs/images/board.png)
*The whole board on a sample project: Your work across the top, then Ideas, Queued and In progress with each member's card.*

![A decide open over the board: the question, the PM's recommended option and the other, and a box for your own words](docs/images/decide.png)
*A decide from Your work, open: the question, the PM's recommendation, and room to answer in your own words.*

![A look's before and after on a slider](docs/images/look.png)
*A look's before and after, on the slider: drag to compare, then answer Good or Needs work.*

**Give the PM work** by telling it, or by putting a card on the board (To do for parked ideas, Queued for approved work). The PM proposes the task and waits for your go; it never starts work from its own ideas. It then queues a card (`ringmaster next add`), writes a brief (`ringmaster new-task`, which refuses a brief without a `Target:`, `Done =` and `Stop if:`) and opens a member:

```sh
ringmaster team auto feature/t12-login .ringmaster/tasks/T12-login.md
```

**Members** (below) work in the background and report through their inbox, which shows under their card. You answer on the board; your answer rings the PM, which acts on it. Routine answers don't wake it: "Merge" on a merge decide, or "Good" on a look with a branch, runs `ringmaster merge <branch> <id>` itself (guard, git merge, answer, done line, board update, sync), and the PM hears about it in its next turn's digest.

**Releases**: the PM plans versions in `releases.json` as work lands. When a version is ready the board offers "Cut <version>"; pressing Release is your go, and the PM tags it. Deploy works the same way for a project with a `deploy` command.

You can talk to the PM in its terminal, but its rules push anything that needs you onto the board, so the terminal mostly says what happened.

## The members and the pool

A member is another Claude Code session working one task: its own branch, its own git worktree under `teamDir` (default `../<project>-team/<name>`), its own window, and a role file (`playbook/MEMBER.md` unless `roles` says otherwise). It commits as it goes, runs the typecheck and the tests its change touches, writes a report on its branch, and reports done. It never merges or pushes; the PM reviews the report and the diff and merges.

The **pool** is `eng1…eng<pool>`. `ringmaster team auto` picks the lowest free one. Each pool member has one terminal window that stays open and reads "`<project>-<name> · free`" between tasks; each task starts a new conversation, so nothing carries over except a short handoff note. When the task's done is reported, the member's Claude exits. Members outside the pool (named by role) get one window per task, and `ringmaster team prune` removes merged, clean worktrees of those.

Members compact their context at 200k tokens, and are asked at 185k to write a handoff first. A small fix (tier S) takes a paragraph instead of a brief and opens on a lighter model; up to four small fixes that touch the same files go to one member as a batch.

## Heavy jobs

Whole test suites, benchmarks, builds and headless browsers are heavy. In the PM's and members' sessions a hook refuses them as plain commands on the working machine when a PC is set up and up; the single way to run them is `ringmaster heavy`:

```sh
ringmaster heavy <label> --kind suite pnpm test
```

`--kind` is `suite`, `capture`, `bench` or `build`. With no PC set up this runs the command on the working machine, under a slot lock so concurrent jobs queue instead of piling up (`--on laptop` says so explicitly). Nothing else needs configuring: this is the default.

**If you have a second machine** (a "PC"), point Ringmaster at it and the same command runs there. Set `pc` in the machine config (`~/.config/ringmaster/config.json`) or `heavy.pc` in the project's config to an SSH host name. Then jobs go to the PC when it answers within 2 seconds, and to the working machine when it doesn't (the board shows a run item while it's down); `--on pc` insists on the PC:

```sh
ringmaster heavy <label> --kind suite --on pc pnpm test     # fails ("asked for the pc, but pc off") if the PC isn't there
```

On the PC the working tree is pushed to a bare repo (`~/<repo>.git`, made on first use), checked out, its dependencies installed when the lockfile changed, and the command run with its output streamed back. Jobs take slot locks on each machine so they never overload it, wait in arrival order when all are busy, and a bench takes the whole machine. Limits per kind (`pcLimits`) and the slot folder (`pcLockDir`) are in `playbook/CONFIG.md`; the full behaviour is described at the top of `core/heavy.mjs`.

## Connecting remotely

For the PC and for the phone, the recommended link is [Tailscale](https://tailscale.com): put the machines on one tailnet and nothing else is exposed. Ringmaster's board listens on localhost only, and `ringmaster previews` on 127.0.0.1 only; Tailscale is what carries them to your phone.

- **The PC over SSH:** set `pc` (machine config) to the PC's tailnet host name, e.g. `my-pc` (or `my-pc.<tailnet>.ts.net`); it is passed to `ssh` as the host, so it must work with a plain `ssh my-pc`.
- **The board on a phone:** on the machine that runs the board, `tailscale serve --bg 4777` (the board's port), and set `remoteHost` in the machine config to that machine's tailnet name, e.g. `laptop.<tailnet>.ts.net`. The board then accepts that name as Host and as an https origin; Tailscale's own access rules decide which devices reach it. `ringmaster doctor` checks that the name leads to the board.

  <img src="docs/images/phone.png" alt="The board on a phone: Your work spread out, a decide on top, the columns behind tabs" width="300">

  *The board on a phone (402 px wide): Your work spread out with a decide on top, the columns behind tabs.*
- **Previews on a phone:** `ringmaster previews` (the `ringmaster-previews` service) serves built previews on 127.0.0.1:4790; reach them behind `tailscale serve --set-path /preview` (`previewsDir` and `previewsPort` in the machine config change the folder and port).
- If Tailscale isn't on PATH with its default socket (a user-space install), `tailscale: { "cli": "<path>", "socket": "<path>" }` in the machine config tells `ringmaster doctor` where it is.

## Commands

`ringmaster help` prints every command with all its flags; this is the short version.

| | |
|---|---|
| **Set up** | `install`, `init`, `sync [--dry]`, `doctor`, `page` |
| **Run** | `pm [claude args]`, `board [--read-only]`, `watchdog [--dry]`, `previews` |
| **Team** | `team <name> <branch> <brief>`, `team auto …`, `team pick`, `team prune [--dry]`, `close <name>`, `sessions list\|sweep`, `reply [--back] <member> "<text>"`, `report progress\|done\|blocked\|question "<text>"` (a member's) |
| **Work and the queue** | `next add\|take\|hold\|unhold\|unqueue\|close\|category`, `new-task <ID> <slug> "<title>"`, `ask '<json>'`, `looks add\|edit`, `answer <id>`, `withdraw <id> "<why>"`, `show <id>`, `status`, `checkin` |
| **Landing work** | `merge <branch> [<D###\|L###>] [--fix\|--feature\|--breaking]`, `reviewed`, `done`, `suite status\|run`, `commit "<msg>" <files>` |
| **Releases** | `release status\|plan\|ready\|tagged\|deploy`, `stats`, `metrics`, `eval` |
| **Heavy and external** | `heavy <label> --kind … <command>` (`--on pc` with a PC), `codex <card> -- <args>`, `frames <recording>` |

The PM uses most of the middle rows itself; as the designer you mostly need `install`, `init`, `pm`, and the board.

## Troubleshooting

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

## Layout

- `bin/ringmaster`: the CLI (install, init, pm, team, sync, watchdog and the PM's helpers).
- `core/`: the scripts the hooks and the CLI run; `core/board/` the board server; `core/settings/` the hooks' settings; `core/types.d.ts` the shapes of the data files; `core/eval/` the eval runner.
- `board/`: the board's web page (React, built with Vite into `board/dist`, served by `ringmaster board`).
- `playbook/`: the PM's and members' rules, the brief template, the reviewer agent, and `CONFIG.md`.
- `doorbell/`, `mailbox/`: the two Claude Code plugins the PM (the bell that wakes it on your answers) and members (the mailbox that delivers the PM's replies) load.
- `systemd/`: the watchdog timer and the board and previews services.
- `eval/`: frozen cards the eval re-runs as a test of the harness.
- `test/`: `pnpm install` in the clone, then `pnpm test` (vitest), against scratch projects.

The hooks run from a copy, `~/.local/share/ringmaster/current`, which `ringmaster sync` brings up to this repo's `main`.

## Licence

MIT, see [LICENSE](LICENSE).
