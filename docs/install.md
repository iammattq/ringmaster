# Install

What Ringmaster needs on your machine, and what `ringmaster install` does. Back to the [README](../README.md).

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
| Optional: **a second machine over SSH** (the "PC") | Not needed: by default everything runs on one machine. With one, whole test suites, builds and headless browsers run there instead (see [Heavy jobs](heavy-jobs.md)). |
| Optional: **Tailscale** (recommended for anything remote) | Reaching the PC and opening the board and previews from a phone (see [Connecting remotely](remote.md)). |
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
