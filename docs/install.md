# Install

What Ringmaster needs on your machine, how `install.sh` and `ringmaster setup` set it up, and what `ringmaster install` does. Back to the [README](../README.md).

## What it needs

| Needs | Why |
|---|---|
| Linux with **systemd user units**, or **macOS 12.3 or newer** with **Homebrew** | `ringmaster install` installs a watchdog timer (every 5 minutes), the board server and the previews server as user services (launchd agents on a Mac). `RINGMASTER_NO_TIMER=1` skips them; you then run `ringmaster board` and `ringmaster watchdog` yourself. On a Mac, Homebrew installs node, git, `flock`, bash 5 and pnpm. |
| **Claude Code** (`claude` on PATH) | The PM and the members are Claude Code sessions. `ringmaster pm` runs `claude` with the PM's rules, hooks and a reviewer sub-agent. |
| **node** | Everything in `core/` is node ESM. There is no `engines` pin; the project is developed on node 24. |
| **pnpm** | `ringmaster install` installs the harness's two runtime dependencies (`web-push`, and `uqr` for `ringmaster phone`'s QR code) and builds the board page with it. Any pnpm from 10 on works, and the setup installs the newest: the board page approves esbuild's install step (`board/pnpm-workspace.yaml`), which pnpm 11 and newer need. The systemd units get the PATH of the node and pnpm that ran `install`. |
| **git 2.54 or newer** | Members' progress lines come from a post-commit hook that `ringmaster team` installs as a git *config* hook, which only git 2.54+ runs. Older git still works; `ringmaster team` warns and the PM sets members' `now` by hand. Apple's git is older: on a Mac, Homebrew's goes first on PATH. |
| `bash`, `flock`, `python3` | The CLI and `team.sh` are bash; `flock` serialises merges and heavy jobs; `python3` reads `hyprctl` output in the launcher (Linux only: a Mac doesn't need it). |
| A terminal: **ghostty** or **xdg-terminal-exec** (on a Mac, **Ghostty.app**) | Members open in their own windows. Set the machine config's `terminal` for anything else (a program that takes the command to run). On a Mac it's tmux *or* Ghostty, not both: the setup asks which (below). |
| Optional: **Codex** (`codex`) | Members use it to make images; nothing else needs it. The setup offers to install it (`npm install -g --prefix ~/.local @openai/codex` on Linux, Homebrew's `codex` cask on a Mac); a no skips it. Sign in with `codex login` yourself. |
| Optional: **Hyprland** (`hyprctl`) | Lets `workspace` in the machine config put members' windows on a workspace of their own so your desktop stays clear. Without it, windows open where they open. |
| Optional: **a second machine over SSH** (the "PC") | Not needed: by default everything runs on one machine. With one, whole test suites, builds and headless browsers run there instead (see [Heavy jobs](heavy-jobs.md)). |
| Optional: **Tailscale** (recommended for anything remote) | Reaching the PC and opening the board and previews from a phone (see [Connecting remotely](remote.md)). |
| Optional: **tmux**, **Codex**, **Antigravity (`agy`)** | tmux runs members hidden, watched from the board; without it they open in windows. On a Mac it's needed only if you pick hidden in the setup; Codex for `ringmaster codex`; `agy` for members started with `AGENT=agy`. |

## Setup

```sh
curl -fsSL <this repo>/install.sh | RINGMASTER_REPO=<this repo> bash
```

On a Linux computer with no Ringmaster it first asks what the computer is for:

- **Set up Ringmaster here**, the default: everything below.
- **Add this computer to my Ringmaster**, which is on another computer: this one then runs tests and builds for it. `… | bash -s -- --add` goes straight there. It needs a terminal, and stops on a Mac. It installs Node, Git, curl, pnpm, Tailscale, an SSH server and a few system tools for every user of the computer, each shown and run only after a yes. On Debian and Ubuntu pnpm comes from npm's registry. See [Add a computer](remote.md#add-a-computer).

Bash reads all of `install.sh` before it runs any of it, so a download that is cut short runs nothing.

`install.sh` is plain bash (Apple's bash 3.2 runs it). On Linux it needs node 20 or newer and git; when one is missing it shows your package manager's command for it (pacman, apt or dnf) and runs it only after you answer yes, so `sudo` asks for your password itself and never runs unseen. None of the commands passes `-y`: the package manager lists what it adds, upgrades or removes and asks again itself. On Arch that's `pacman -Syu`, which brings the system up to date too (Arch doesn't support installing on a partial upgrade): it says so before it asks, and pacman lists the upgrade and asks again itself. On Ubuntu 24.04 and Debian 12, whose own node is 18, it's NodeSource's node 22. NodeSource's setup script first installs the packages it needs to add its repository (apt-transport-https, ca-certificates, curl, gnupg, and what they need) without asking, and install.sh says so before its yes. That comes after removing the distro's `npm` if it's installed (the two conflict): it lists every package that removal takes with it, and apt asks before it removes them. NodeSource's node then replaces the distro's, which takes with it every package that needs the old one (the distro's `node-*` libraries, eslint): apt lists those too and asks. On a Mac it needs Homebrew, node 20 or newer, git 2.54 or newer, `flock`, bash 5 and pnpm. Without Homebrew it shows Homebrew's own installer and runs it only after a yes; the installer lists what it installs (Homebrew, and Apple's Command Line Tools if they aren't there) and asks again itself, and `sudo` asks for your password. When Homebrew isn't on your PATH in a new terminal, it offers to add Homebrew's `eval "$(/opt/homebrew/bin/brew shellenv)"` line to `~/.zprofile` (`~/.bash_profile` for bash), again after a yes. For the rest it shows one plain `brew install` command, as Homebrew's own guides give it (`brew install git flock bash pnpm`), says Homebrew may update itself first, lists what Homebrew would install or upgrade with it (a dry run, dependencies included), and runs it only after a yes. That yes is the one ask: Homebrew, which asks again itself at a terminal, runs with nothing on its input, as the setup runs it, so it doesn't. When it can't list (an older Homebrew without `--dry-run`) install.sh doesn't offer to run it: it says to run it yourself. Homebrew needs no `sudo` for these. It then clones `RINGMASTER_REPO` (by default the public repo, https://github.com/iammattq/ringmaster) into `RINGMASTER_DIR` (default `~/Projects/ringmaster`), or uses the checkout it runs from, and hands over to `ringmaster setup`.

`ringmaster setup` (also `bin/ringmaster setup` in any checkout) is a full-screen setup in four steps:

1. **Checks**: Linux and systemd user units, node, Claude Code and its sign-in, pnpm, git, `flock`, `python3` and a terminal. On a Mac: macOS and Homebrew, node, Claude Code and its sign-in (Claude Code keeps it in the Keychain; the setup only looks that the item is there, never reads the token, so macOS doesn't ask), pnpm, git 2.54 or newer and `flock`, with no `python3`; then it asks once where your team's sessions run: "a. Hidden, watched from the board (needs tmux)" (the default) or "b. Each in its own Ghostty window". It writes the answer to the machine config's `memberWindows` (`"hidden"` or `"windows"`) and checks only that one's tool: tmux, or Ghostty; the other's row says it isn't needed. A machine config that already has `memberWindows` isn't asked again. When the picked one can't be put in, `s` switches to the other (writing it) and checks that one instead. The doctor never asks and never switches: unset, it checks for tmux. A Mac without Ghostty opens the PM's window and the board's Open terminal in Terminal.app. Last, Codex, which is optional (for images): found, it shows its version, and warns "run codex login yourself" when `codex login status` says it isn't signed in (only that command's exit code is used; its sign-in files are never read); missing, it offers to install it, and a no skips it, so the setup never waits on it. What it can fix (Claude Code, pnpm; on a Mac also git, `flock`, tmux and Ghostty, with Homebrew's plain command (`brew install --cask ghostty`, `brew install tmux`), the line above it saying Homebrew may update itself first and its dry-run list shown above the question; a git Homebrew already has is upgraded, with no undo; pnpm, `flock` or Ghostty Homebrew already has but the setup can't find get no fix, only `brew link` or `brew reinstall --cask ghostty` to run yourself) it offers to fix, showing the command and asking yes first; what it can't, it shows the command for, and waits for `r` to check again (or `s` to go on without it, where Ringmaster can).
2. **Install**: runs `ringmaster install` (below) and shows its steps as they happen.
3. **First project**: asks for a folder (tab completes), offers `git init` if it isn't a repo (on `main`, with an empty first save, so a member can branch from it), and runs `ringmaster init` there. With your first new project it asks for a name for this computer (`laptop`, say), saved in the project's settings, where anyone with the repo can read it, and shows the command that commits them. A repo that already runs on another of your computers says so first, and is set up here only after a yes. So is one that brings commands of its own for Ringmaster to run, after showing them.
4. **Done**: lists every change it made with how to undo it, and what an undo leaves behind (this machine's settings in `~/.config/ringmaster/config.json`, the project's line in it), and opens the board.

With `NO_COLOR`, `TERM=dumb`, a pipe or a terminal under 80 × 24 it prints the same steps as plain lines and asks its questions as `[y/N]` prompts. `ringmaster setup --intro` plays only the opening.

## Install

By hand, without the setup:

```sh
git clone <this repo> ~/Projects/ringmaster
~/Projects/ringmaster/bin/ringmaster install
```

Run it from a checkout of this repo (it refuses otherwise). It:

- records the checkout as the harness's **source** (`source` in `~/.config/ringmaster/config.json`);
- copies the checkout's `main` into `~/.local/share/ringmaster/releases/<hash>` and points `~/.local/share/ringmaster/current` at it. Hooks and scripts always run from that copy, never from your working tree; a `main` that doesn't parse keeps the last good copy;
- builds the board page in the background (here with pnpm, or on the PC if you have set one up);
- installs and starts three systemd user units in `~/.config/systemd/user/`: `ringmaster-watchdog.timer` (runs `ringmaster sync` then `ringmaster watchdog` every 5 minutes), `ringmaster-board.service` and `ringmaster-previews.service`. On a Mac, three launchd agents in `~/Library/LaunchAgents` instead: `com.ringmaster.watchdog`, `com.ringmaster.board` and `com.ringmaster.previews`;
- links `~/.local/bin/ringmaster` to the current copy. Make sure `~/.local/bin` is on your PATH.

The board is then at **http://localhost:4777** (machine config `port` to change it; the server listens on localhost only).

`ringmaster sync` brings the installed copy up to the source's `main`. The PM's start and the watchdog timer both run it, so merging to this repo's `main` is how Ringmaster itself updates.

## Checking an install

`ringmaster setup --doctor` (or `ringmaster doctor` on a terminal) checks an installed machine on one screen, in three groups:

- **This machine**: the setup's own checks (step 1 above), Codex (optional) among them.
- **Versions**: which version the harness copy, the board, each open page and each project's doorbell run, marked when one is behind; the phone and the notifications; a unit that can't find node or pnpm on its PATH.
- **Running**: the board, previews and watchdog services (systemd user units; launchd agents on a Mac), whether the board answers, each project's doorbell (no answer left unrung over 5 minutes, and its process still running when it names one), and the PC over SSH (skipped when the machine config names none).

It only looks. Where it can put something right, such as starting a stopped service, it shows the command and asks first, as the setup does; `enter` goes on past anything left as it is, so one run shows everything. The end lists what's left to put right and any change made, with its undo; answering no to everything changes nothing. It exits 1 when anything fails, 0 otherwise (a warning or a skip is fine; Codex, being optional, never fails it).

`ringmaster doctor --plain`, or `ringmaster doctor` into a pipe or a script, prints just the versions as plain lines, as it always has. Under `NO_COLOR`, `TERM=dumb` or a terminal under 80 × 24, `--doctor` prints its checks as lines with `[y/N]` prompts.

