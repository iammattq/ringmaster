# The new Mac user's install, checked (T279)

`.github/workflows/mac-install.yml` runs on every push to the public copy's main, on every PR to it (a release's PR
merges only once it passed, T398: `release publish --finish` waits for it beside "Test suite" and "Private-data scan"),
and by hand (Actions → Mac install → Run workflow), on GitHub's free `macos-latest` runner. Its check is named
"A new Mac user installs Ringmaster". It walks a new user's whole path:

1. **fresh**: Homebrew removed with its own uninstaller; then nothing Ringmaster needs is on the clean PATH
   (`/usr/bin:/bin:/usr/sbin:/sbin`). A stand-in `claude` goes in `~/.local/bin`.
2. **install**: `bash install.sh` under a pseudo-terminal, in plain mode, every question answered yes (and where
   members run, the first choice: hidden, in tmux). It installs Homebrew, node, git, flock, bash, pnpm, tmux, then
   Ringmaster, and makes a scratch project. A question it doesn't know (Homebrew asking again itself), a password
   prompt, or 5 minutes with no output fails the step at once, naming the screen it was on and its last line.
3. **tui**: `ringmaster setup` at 100 x 30 draws its first page and quits cleanly on q.
4. **board**: the board answers on its port with its page and the scratch project's state.
5. **member**: `ringmaster team auto` starts a member (the stand-in claude, in a stand-in terminal) in its own
   worktree, and `ringmaster close` stops it.

A failed run keeps the logs (the setup's, the board's, the harness's) as the `mac-install-logs` artifact.

| File | What it is |
| --- | --- |
| `check.sh` | the steps, one per name (`fresh install tui board member`, or `all`); runs only with `CI=true` or `MAC_CI_OK=1`, since it removes Homebrew |
| `drive.py` | plays the user at a pseudo-terminal: answers the install's and the setup's questions, or opens the setup's screen and presses q |
| `claude` | the stand-in Claude Code: a version, and a member session that waits, idle, until it is stopped. Nothing signs in |
| `window` | the stand-in terminal (the machine config's `terminal`): runs a window's command with no screen |
| `linux-container.sh` | the same check in a throwaway Ubuntu 24.04 container, Mac-only parts skipped: `ringmaster heavy t279-ci --kind suite --on pc bash test/mac-ci/linux-container.sh` |

No secrets: the setup's sign-in check is passed with `ANTHROPIC_API_KEY` set to a stand-in value, and no step calls
Claude. The job doesn't run on a private repository, where macOS minutes are paid.
