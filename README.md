# Ringmaster

<p align="center"><img src="docs/images/launch.gif" alt="The Ringmaster word mark; the ring's three dashes ride in as a line, loop into the ring and ride out again" width="720"></p>
<p align="center"><em>The board's launch loop, which plays while it connects.</em></p>

Ringmaster is a harness for running a software project with one Claude Code **PM** session and a team of **member** sessions, steered by a human, the **designer**, through a web board of decisions, looks and commands. The PM turns the designer's instructions into briefs, starts members, reviews their work and keeps the board true; the PM is held to its rules by hooks. Members each work on one task at a time in their own git worktree, report through an inbox, and never merge: the PM does, on the designer's word.

It grew out of running a team of Claude sessions on a game, where the hard part turned out not to be the code but keeping the designer's decisions, the work in flight and the review loop straight. Ringmaster is that bookkeeping, made into hooks, scripts and a board. It is one person's working tool: expect rough edges.

## A day with it

You start the PM in your project and open the board. The designer's attention is the scarce resource, so the board shows only what needs you: a **decide** (a question, with the PM's recommendation), a **look** (something to open and see, answered Good or Needs work) or a **run** (something only you can do on your machine). You give the PM work by telling it or by putting a card on the board; it proposes, waits for your go, writes a brief and opens a member. You answer on the board, and merges and releases happen on your word.

![The board for a sample project: Build and Deploy, a map with a station for each step from Queued to Prod, and the For you button at the bottom left](docs/images/board.png)
*Build and Deploy on a sample project: each card at the station its work has reached, from Queued to Prod. **For you**, at the bottom left, opens what needs you.*

![A decide open over the board: the question, the PM's recommended option and the other, and a box for your own words](docs/images/decide.png)
*A decide from For you, open: the question, the PM's recommendation, and room to answer in your own words.*

![A look's before and after on a slider](docs/images/look.png)
*A look's before and after, on the slider: drag to compare, then answer Good or Needs work.*

## What it needs

Linux with systemd user units, or macOS 12.3 or newer with Homebrew; [Claude Code](https://claude.com/claude-code), node, pnpm, git (2.54 or newer is best), and a terminal such as ghostty; a Mac uses tmux or Ghostty for its members, picked in the setup. A Hyprland desktop, a second machine over SSH and Tailscale are optional. The full list, with why, is in [Install](docs/install.md).

## Quick start

```sh
curl -fsSL <this repo>/install.sh | RINGMASTER_REPO=<this repo> bash
```

That finds node and git (and offers your package manager's command for them; on a Mac, Homebrew's for node, git, flock, bash and pnpm), clones Ringmaster into `~/Projects/ringmaster` and runs `ringmaster setup`: a full-screen setup that checks the machine, offers a fix for what it can fix, installs, adds your first project and opens the board. Already have a checkout? Run `bin/ringmaster setup` in it. By hand, the same steps are:

```sh
git clone <this repo> ~/Projects/ringmaster
~/Projects/ringmaster/bin/ringmaster install     # make sure ~/.local/bin is on your PATH

cd ~/Projects/my-project                         # a git repo
ringmaster init
ringmaster pm                                    # starts the PM
```

Then open the board at **http://localhost:4777** and tell the PM what you want built.

## Read more

- [Install](docs/install.md): what it needs in full, what `install.sh` and `ringmaster setup` do, and what `ringmaster install` does.
- [Add it to a project](docs/projects.md): `ringmaster init` and the config keys.
- [A day with it](docs/day.md): the PM, the board, work, merges and releases in detail.
- [The members and the pool](docs/members.md): the sessions that do the work.
- [Heavy jobs](docs/heavy-jobs.md): test suites, builds and browsers, and the optional PC.
- [Connecting remotely](docs/remote.md): the PC and the phone over Tailscale.
- [Commands](docs/commands.md): the CLI at a glance.
- [Troubleshooting](docs/troubleshooting.md): messages you may meet.
- [Layout of the repo](docs/layout.md): where things live.
- [`playbook/PM.md`](playbook/PM.md): what the PM is actually told to do. [`playbook/CONFIG.md`](playbook/CONFIG.md): every config key.

## Licence

PolyForm Noncommercial 1.0.0: free for personal and non-commercial use; for anything commercial, ask. See [LICENSE](LICENSE). Versions published before this change remain under MIT.
