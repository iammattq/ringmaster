#!/usr/bin/env bash
# The new user's whole path, checked on a throwaway machine (T279): GitHub's Macs run it on every push to the public
# copy's main and every PR to it (.github/workflows/mac-install.yml), and a Linux container stands in for one (linux-container.sh).
#
#   bash test/mac-ci/check.sh <step>…|all      from a Ringmaster checkout whose main is the commit to check
#
#   fresh    make the machine look new: on a Mac, Homebrew removed with its own uninstaller; then nothing Ringmaster
#            needs may be on the clean PATH (/usr/bin:/bin:/usr/sbin:/sbin), so the runner's own node, pnpm and git
#            extras don't count; the stand-in claude goes in ~/.local/bin, where Claude Code's installer puts it
#   install  `bash install.sh` in plain mode under a pseudo-terminal (drive.py), with that PATH, answering yes: it
#            installs Homebrew and every dependency itself (a distro's packages on Linux), then the setup installs
#            Ringmaster and makes the scratch project (~/Projects/ci-scratch)
#   tui      the setup's screen under a pseudo-terminal (100 x 30): it draws its first page, and quits cleanly on q
#   board    the board answers on its port with its page, and serves the scratch project
#   member   a member starts in the scratch project (`ringmaster team auto`, with the stand-in claude and a stand-in
#            terminal, test/mac-ci/window) and stops (`ringmaster close`)
#
# It changes the machine it runs on (it removes Homebrew), so it runs only where CI=true or MAC_CI_OK=1. Each step
# says what broke in plain words; the logs (the setup's, the board's, the install's) are in MAC_CI_LOGS (default
# ~/mac-ci-logs), which a failed run keeps as its artifact. Steps after the first read what the earlier ones left there.
# The sign-in: ANTHROPIC_API_KEY is set to a stand-in value for the setup's sign-in check only; nothing calls Claude.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
os="$(uname -s)"
logs="${MAC_CI_LOGS:-$HOME/mac-ci-logs}"
project="${MAC_CI_PROJECT:-$HOME/Projects/ci-scratch}"
name="$(basename "$project")"
clean_path=/usr/bin:/bin:/usr/sbin:/sbin
harness="$HOME/.local/share/ringmaster"
mkdir -p "$logs"

say() { printf '%s\n' "$*"; }
fail() { say "FAILED ($current): $*" >&2; exit 1; }
current=""
begin() { current="$1"; say ""; say "==== $1"; }
# what a failed step leaves for the artifact: the harness's logs, its sync record and the board page's build log
keep_logs() {
  local rc=$?
  [ "$rc" = 0 ] && return 0
  mkdir -p "$logs/harness"
  cp -R "$harness/logs" "$logs/harness/" 2>/dev/null || true
  cp "$harness/sync.json" "$logs/harness/" 2>/dev/null || true
  for f in "$harness"/releases/*/board-build.log "$harness"/releases/*/install.log; do
    [ -f "$f" ] && cp "$f" "$logs/harness/$(basename "$(dirname "$f")")-$(basename "$f")"
  done
  cp -R "$HOME/.ci-window" "$logs/windows" 2>/dev/null || true
  cp "$HOME/.ci-claude/runs.jsonl" "$logs/claude-runs.jsonl" 2>/dev/null || true
  say "The logs are in $logs." >&2
}
trap keep_logs EXIT

# A new user's environment: nothing from this one but who they are, and the clean PATH (or the one given). Not CI:
# Homebrew's installer skips its "Press RETURN" (and sudo's check) when CI is set, and a new user sees both
fresh_env() { # <PATH> <command…>
  local path="$1"; shift
  env -i HOME="$HOME" USER="${USER:-$(id -un)}" LOGNAME="${LOGNAME:-$(id -un)}" SHELL="$user_shell" \
    TMPDIR="${TMPDIR:-/tmp}" LANG="${LANG:-en_US.UTF-8}" PATH="$path" "$@"
}
# a new Mac user's shell is zsh; on Linux the account's own
if [ "$os" = Darwin ]; then user_shell=/bin/zsh; else user_shell="$(getent passwd "$(id -un)" 2>/dev/null | cut -d: -f7)"; user_shell="${user_shell:-/bin/bash}"; fi

# The PATH a new terminal has once the install is done: Homebrew's (on a Mac), the system's, ~/.local/bin
user_path() {
  local p="$clean_path" b
  if [ "$os" = Darwin ]; then
    for b in /opt/homebrew/bin /usr/local/bin; do if [ -x "$b/brew" ]; then p="$b:$(dirname "$b")/sbin:$p"; break; fi; done
  fi
  echo "$p:$HOME/.local/bin"
}

step_fresh() {
  begin "Make this machine look like a new user's"
  if [ "$os" = Darwin ]; then
    local brew="" b
    for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && brew="$b"; done
    if [ -n "$brew" ]; then
      say "Removing Homebrew ($brew) with its own uninstaller"
      NONINTERACTIVE=1 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/uninstall.sh)" >"$logs/brew-uninstall.log" 2>&1 \
        || { tail -20 "$logs/brew-uninstall.log" >&2; fail "Homebrew's uninstaller failed"; }
      # what it leaves (its own list of "possible Homebrew files"): the folders it lived in, so its installer starts clean
      sudo rm -rf /opt/homebrew /usr/local/Homebrew /usr/local/Caskroom /usr/local/Cellar /usr/local/bin/brew
    fi
    for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ ! -e "$b" ] || fail "Homebrew is still at $b"; done
  fi
  # nothing Ringmaster needs (bar git, which a Mac has as Apple's 2.39) may be found on the clean PATH
  # (Linux has flock already, in util-linux)
  local c found=() need=(node pnpm ringmaster)
  [ "$os" != Darwin ] || need+=(brew flock)
  for c in "${need[@]}"; do
    if fresh_env "$clean_path" sh -c "command -v $c" >/dev/null 2>&1; then found+=("$c ($(fresh_env "$clean_path" sh -c "command -v $c"))"); fi
  done
  [ ${#found[@]} = 0 ] || fail "the clean PATH ($clean_path) still finds: ${found[*]}"
  [ ! -e "$harness" ] || fail "Ringmaster is installed already ($harness)"
  say "The clean PATH finds none of ${need[*]}; git is $(fresh_env "$clean_path" sh -c 'command -v git && git --version' 2>/dev/null | tr '\n' ' ' || echo 'not here')"
  # the stand-in claude, where Claude Code's installer puts the real one
  mkdir -p "$HOME/.local/bin"
  if [ -e "$HOME/.local/bin/claude" ] && ! grep -q 'mac-ci stand-in claude' "$HOME/.local/bin/claude" 2>/dev/null; then
    fail "$HOME/.local/bin/claude is a real claude: not replacing it"
  fi
  cp "$here/claude" "$HOME/.local/bin/claude"; chmod +x "$HOME/.local/bin/claude"
  say "The stand-in claude is in ~/.local/bin"
}

step_install() {
  begin "Install: bash install.sh, answering yes, in plain mode"
  [ -x "$HOME/.local/bin/claude" ] || fail "no stand-in claude in ~/.local/bin (run the fresh step first)"
  [ ! -e "$project" ] || fail "the scratch project $project is there already"
  # from the checkout, as a user who cloned it would; the answers come from the pseudo-terminal (install.sh's /dev/tty)
  (cd "$repo" && fresh_env "$clean_path" NO_COLOR=1 ANTHROPIC_API_KEY=ci-stand-in-not-a-key \
    python3 "$here/drive.py" setup --log "$logs/setup.log" --folder "$project" --timeout 3000 -- bash "$repo/install.sh") \
    || fail "install.sh and the setup didn't finish (the setup's log: $logs/setup.log)"
  # what a new terminal needs to find now
  local p c miss=()
  p="$(user_path)"
  for c in node git pnpm flock ringmaster claude; do fresh_env "$p" sh -c "command -v $c" >/dev/null || miss+=("$c"); done
  [ ${#miss[@]} = 0 ] || fail "after the install, $p doesn't find: ${miss[*]}"
  if [ "$os" = Darwin ]; then
    local v; v="$(fresh_env "$p" git --version)"
    case "$v" in *Apple*) fail "git is still Apple's ($v)" ;; esac
    fresh_env "$p" bash -c '[ "${BASH_VERSINFO[0]}" -ge 5 ]' || fail "bash on PATH is older than 5"
  fi
  [ -d "$project/.ringmaster" ] || fail "the setup didn't set up the scratch project ($project)"
  # informational: what a new login shell finds by its profile alone (not a failure: Claude Code's own installer is
  # what usually adds ~/.local/bin, and the stand-in doesn't)
  local login
  local look="node ringmaster"; [ "$os" != Darwin ] || look="brew $look"
  login="$(fresh_env "$clean_path" "$user_shell" -lc 'for c in '"$look"'; do command -v $c >/dev/null && echo "  finds $c" || echo "  does NOT find $c"; done' 2>&1 || true)"
  say "A new login shell ($user_shell -l):"; say "$login"
  printf '%s\n' "$login" >"$logs/login-shell.txt"
  say "Installed: $(fresh_env "$p" sh -c 'node --version; git --version; pnpm --version; ringmaster --help >/dev/null && echo ringmaster' | tr '\n' ' ')"
}

step_tui() {
  begin "The setup's screen opens, draws its first page and quits on q"
  fresh_env "$(user_path)" TERM=xterm-256color COLORTERM=truecolor \
    python3 "$here/drive.py" tui --log "$logs/tui.log" --cols 100 --rows 30 --timeout 60 -- ringmaster setup \
    || fail "the setup's screen didn't open and quit cleanly (its output: $logs/tui.log)"
}

port() { fresh_env "$(user_path)" node -e 'try { console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).port || 4777) } catch { console.log(4777) }' "$HOME/.config/ringmaster/config.json"; }

# the board's page, by its title in board/index.html (test/mac-ci-drive.test.ts holds them together: T301 renamed it,
# and the check failed on a board that worked, T398)
board_mark='<title>Ringmaster</title>'

step_board() {
  begin "The board answers on its port with its page"
  local url page state i
  url="http://localhost:$(port)"
  # a Linux machine without a systemd user bus (a container) took the setup's "go on without them": the board is
  # started by hand there, as the setup tells that user to
  if [ "$os" = Linux ] && ! systemctl --user show-environment >/dev/null 2>&1; then
    say "No systemd user bus: starting the board by hand (ringmaster board), as the setup says to"
    (cd "$project" && fresh_env "$(user_path)" nohup ringmaster board >"$logs/board.log" 2>&1 </dev/null &)
  fi
  for i in $(seq 1 60); do
    page="$(curl -fsS --max-time 5 "$url/" 2>/dev/null || true)"
    [[ "$page" == *"$board_mark"* ]] && break
    sleep 2
  done
  [[ "$page" == *"$board_mark"* ]] || fail "$url/ didn't serve the board's page in 2 minutes (got: ${page:0:200})"
  [[ "$page" == *"/assets/"* ]] || fail "$url/ is a page with no built assets (the board page didn't build?)"
  say "$url/ serves the board's page"
  state="$(curl -fsS --max-time 10 "$url/api/state?project=$name" 2>&1)" || fail "$url/api/state?project=$name failed: $state"
  [[ "$state" == "{"* ]] || fail "$url/api/state?project=$name isn't the board's state: ${state:0:200}"
  say "$url/api/state?project=$name answers ($(printf '%s' "$state" | wc -c | tr -d ' ') bytes)"
}

# the stand-in claude's last record for this event, as "<pid> <cwd>", or nothing
claude_run() { # <event>
  fresh_env "$(user_path)" node -e 'const fs = require("fs"); let l = []; try { l = fs.readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean).map(JSON.parse); } catch {}
    const r = l.filter(r => r.event === process.argv[2]).at(-1); if (r) console.log(`${r.pid} ${r.cwd}`)' "$HOME/.ci-claude/runs.jsonl" "$1"
}

step_member() {
  begin "A member starts and stops in the scratch project"
  local p brief out run pid cwd i tree
  tree="$(dirname "$project")/$name-team/eng1"
  p="$(user_path)"
  [ -d "$project/.ringmaster" ] || fail "no scratch project at $project (run the install step first)"
  # its windows open in the stand-in terminal: a machine with no screen to open them on
  fresh_env "$p" node "$harness/current/core/machine.mjs" set-default terminal "$here/window"
  # the project's first commit, on main (the setup's git init leaves no commit, and its branch is git's default)
  brief=".ringmaster/tasks/CI1-hello.md"
  mkdir -p "$project/.ringmaster/tasks"
  printf '%s\n' '# CI1: Say hello' '' 'Target: the stand-in claude starts in its own worktree.' '' 'Done = it starts, and stops when closed.' '' \
    'Stop if: never; nothing here runs a real Claude.' '' 'Settled:' '- nothing' >"$project/$brief"
  git -C "$project" symbolic-ref HEAD refs/heads/main 2>/dev/null || true
  git -C "$project" add -A
  git -C "$project" -c user.name="CI" -c user.email="ci@example.invalid" commit -qm "The project's start" || fail "couldn't make the scratch project's first commit"
  [ "$(git -C "$project" branch --show-current)" = main ] || fail "the scratch project isn't on main"
  out="$(cd "$project" && fresh_env "$p" ringmaster team auto feature/ci-hello "$brief" 2>&1)" || fail "ringmaster team auto failed: $out"
  say "$out"
  for i in $(seq 1 60); do run="$(claude_run start)"; [ -n "$run" ] && break; sleep 1; done
  [ -n "$run" ] || fail "the member's claude never started (the window's log is in $logs/windows)"
  pid="${run%% *}"; cwd="${run#* }"
  [ "$(cd "$cwd" && pwd -P)" = "$(cd "$tree" && pwd -P)" ] || fail "the member's claude started in $cwd, not its worktree $tree"
  [ "$(git -C "$tree" branch --show-current)" = feature/ci-hello ] || fail "the member's worktree isn't on feature/ci-hello"
  say "eng1's claude started (pid $pid) in $tree, on feature/ci-hello"
  local seen=""
  for i in $(seq 1 20); do seen="$(cd "$project" && fresh_env "$p" node "$harness/current/core/slots.mjs" claude eng1 2>/dev/null || true)"; [ "$seen" = "$pid" ] && break; sleep 1; done
  [ "$seen" = "$pid" ] || fail "the harness doesn't see eng1's claude (slots.mjs claude eng1: '${seen}', want $pid)"
  out="$(cd "$project" && fresh_env "$p" ringmaster close eng1 2>&1)" || fail "ringmaster close eng1 failed: $out"
  say "$out"
  for _ in $(seq 1 30); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
  ! kill -0 "$pid" 2>/dev/null || fail "eng1's claude (pid $pid) still runs after ringmaster close"
  [ -n "$(claude_run stop)" ] || fail "eng1's claude didn't stop on its TERM"
  say "eng1's claude stopped; its slot is free"
  # the slot's window (the stand-in terminal) runs on: end it and all it started
  local w
  for w in "$HOME"/.ci-window/*.pid; do [ -f "$w" ] && kill -TERM -- "-$(cat "$w")" 2>/dev/null || true; done
}

steps=("$@")
[ ${#steps[@]} -gt 0 ] || { sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//' >&2; exit 2; }
[ "${steps[0]}" != all ] || steps=(fresh install tui board member)
if [ "${CI:-}" != true ] && [ "${MAC_CI_OK:-}" != 1 ]; then
  say "check.sh changes the machine it runs on (on a Mac it removes Homebrew): it runs only in CI (CI=true) or with MAC_CI_OK=1." >&2
  exit 2
fi
for s in "${steps[@]}"; do
  case "$s" in fresh|install|tui|board|member) "step_$s" ;; *) say "check.sh: no step $s (fresh, install, tui, board, member, all)" >&2; exit 2 ;; esac
done
current=""
say ""; say "==== Passed: ${steps[*]}"
