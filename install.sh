#!/usr/bin/env bash
# Ringmaster's bootstrap: from a bare Linux machine or Mac to `ringmaster setup`.
#
#   curl -fsSL <this repo>/install.sh | RINGMASTER_REPO=<this repo> bash      or, in a checkout:   bash install.sh
#
# On Linux it finds node and git, and when one is missing offers the distro's command for it (pacman, apt or dnf): it
# shows the command and runs it only after a yes (sudo asks for your password itself). On a Mac (T273) it does the same
# through Homebrew, for node, git 2.54 or newer, flock, bash and pnpm, offering Homebrew's own installer first when
# there's no Homebrew. Then it clones the repo (RINGMASTER_REPO, into RINGMASTER_DIR, default ~/Projects/ringmaster)
# unless it runs from a checkout already, and hands over to `ringmaster setup`, which checks the rest, installs and adds
# your first project.
# Stand-ins for the tests: INSTALL_TTY (the terminal the answers come from), INSTALL_BREW (where Homebrew may be when
# it isn't on PATH).
set -euo pipefail

tty="${INSTALL_TTY:-/dev/tty}"
say() { printf '%s\n' "$*"; }
dim() { if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then printf '\033[2m%s\033[0m\n' "$*"; else say "$*"; fi; }
# a yes from the keyboard: under `curl | bash` stdin is the script itself, so the answer comes from the terminal
ask() {
  local a=""
  if [ -r "$tty" ]; then read -r -p "$1 [y/N] " a <"$tty" || true; else say "$1 [y/N] (no terminal to ask: no)"; fi
  case "$a" in y|Y|yes|Yes) return 0 ;; *) return 1 ;; esac
}
fail() { say "$*" >&2; exit 1; }
node_ok() { command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge 20 ]; }
them() { if [ "$1" -gt 1 ]; then echo them; else echo it; fi; }

# A Mac: everything through Homebrew, which needs no sudo for a package (its own installer does, once). Homebrew comes
# first: before it, /usr/bin/git is Apple's stub, and asking it its version opens the Command Line Tools installer
mac() {
  local brew="" found_on_path=1 b
  brew="$(command -v brew || true)"
  if [ -z "$brew" ]; then
    found_on_path=0
    for b in ${INSTALL_BREW:-/opt/homebrew/bin/brew /usr/local/bin/brew}; do if [ -x "$b" ]; then brew="$b"; break; fi; done
  fi
  if [ -z "$brew" ]; then
    local hb='/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"'
    say "Ringmaster installs what it needs on a Mac with Homebrew, and this Mac doesn't have it. Homebrew's own installer puts it in /opt/homebrew (/usr/local on an Intel Mac):"
    say ""
    say "    $hb"
    say ""
    say "It lists what it installs (Homebrew, and Apple's Command Line Tools if they aren't here) and asks before it does; sudo asks for your password."
    ask "Run it?" || fail "Run it yourself, then run this again."
    bash -c "$hb" <"$tty" || fail "Homebrew's installer didn't finish. Run it yourself, then run this again."
    for b in ${INSTALL_BREW:-/opt/homebrew/bin/brew /usr/local/bin/brew}; do if [ -x "$b" ]; then brew="$b"; break; fi; done
    [ -n "$brew" ] || fail "Homebrew still isn't there (looked in ${INSTALL_BREW:-/opt/homebrew/bin and /usr/local/bin})."
  fi
  # Homebrew's bin first on this script's PATH (and so the setup's), ahead of Apple's git and bash
  eval "$("$brew" shellenv)"
  if [ "$found_on_path" = 0 ]; then
    # a new terminal won't have it on PATH: the line Homebrew's installer suggests, in the login shell's profile
    local line="eval \"\$($brew shellenv)\"" profile=""
    case "${SHELL:-}" in */zsh) profile="$HOME/.zprofile" ;; */bash) profile="$HOME/.bash_profile" ;; esac
    if [ -z "$profile" ]; then say "Homebrew isn't on your shell's PATH. Add this to your shell's profile:"; say ""; say "    $line"; say ""
    elif ! grep -qsF "$line" "$profile"; then
      say "Homebrew isn't on your PATH in a new terminal. This line in $profile puts it there:"
      say ""
      say "    $line"
      say ""
      if ask "Add it?"; then printf '\n%s\n' "$line" >>"$profile"; else say "Add it yourself: Ringmaster's commands need Homebrew's node and git."; fi
    fi
  fi

  local missing=() git_v bash_v
  node_ok || missing+=(node)
  git_v="$(git --version 2>/dev/null | sed -n 's/^git version \([0-9]*\)\.\([0-9]*\).*/\1 \2/p')"
  # shellcheck disable=SC2086
  if [ -z "$git_v" ] || ! { set -- $git_v; [ "$1" -gt 2 ] || { [ "$1" -eq 2 ] && [ "$2" -ge 54 ]; }; }; then missing+=(git); fi
  command -v flock >/dev/null || missing+=(flock)
  bash_v="$(bash -c 'echo "${BASH_VERSINFO[0]}"' 2>/dev/null || echo 0)"
  [ "$bash_v" -ge 5 ] || missing+=(bash)
  command -v pnpm >/dev/null || missing+=(pnpm)
  if [ "${#missing[@]}" -gt 0 ]; then
    # the plain command, as Homebrew's and the tools' guides give it (D-T394); Homebrew may update itself first
    local cmd="brew install ${missing[*]}" list
    if command -v node >/dev/null && ! node_ok; then say "node $(node --version) is too old: Ringmaster needs node 20 or newer."; fi
    if [ -n "$git_v" ] && [[ " ${missing[*]} " == *" git "* ]]; then say "$(git --version) is too old: Ringmaster needs git 2.54 or newer (Apple's is older)."; fi
    if [ "$bash_v" -lt 5 ]; then say "This Mac's bash is ${bash_v}.x (Apple's is 3.2): Homebrew's bash 5 goes first on PATH."; fi
    say "Ringmaster needs ${missing[*]}, and this Mac doesn't have $(them ${#missing[@]}). Homebrew installs $(them ${#missing[@]}), no sudo; it may update itself first:"
    say ""
    say "    $cmd"
    say ""
    # what it would install, its dependencies with it: the list before the yes. No list (an older Homebrew without
    # --dry-run), no offer: it isn't run unseen
    list="$("$brew" install --dry-run "${missing[@]}" 2>&1 || true)"
    [[ "$list" == *"Would install"* ]] || [[ "$list" == *"Would upgrade"* ]] || fail "Homebrew can't list what it would install (an older Homebrew?), so this won't run it unseen. Run it yourself, where you see what it does, then run this again."
    say "Homebrew would install (or upgrade) these, with what they need:"
    printf '%s\n' "$list" | sed 's/^/    /'
    say ""
    ask "Run it?" || fail "Run it yourself, then run this again."
    # with no terminal on its stdin, as the setup runs it: Homebrew asks again itself at a terminal ("Do you want to
    # proceed? [y/n]", its default now, T398), after the yes above. It needs no answer (no sudo), and under
    # `curl | bash` stdin is this script, so it reads nothing
    bash -c "$cmd" </dev/null || fail "brew install didn't finish. Run it yourself, then run this again."
    hash -r
    node_ok || fail "node 20 or newer still isn't on PATH (found: $(node --version 2>/dev/null || echo none))."
    git_v="$(git --version 2>/dev/null | sed -n 's/^git version \([0-9]*\)\.\([0-9]*\).*/\1 \2/p')"
    # shellcheck disable=SC2086
    { [ -n "$git_v" ] && set -- $git_v && { [ "$1" -gt 2 ] || { [ "$1" -eq 2 ] && [ "$2" -ge 54 ]; }; }; } || fail "git 2.54 or newer still isn't first on PATH (found: $(git --version 2>/dev/null || echo none)). $(dirname "$brew") should come before /usr/bin; if it does, Homebrew's lists may be old: brew update && brew upgrade git, then run this again."
    command -v flock >/dev/null || fail "flock still isn't on PATH."
    command -v pnpm >/dev/null || fail "pnpm still isn't on PATH."
  fi
}

say ""
say "   ( )  R i n g m a s t e r"
say ""
os="$(uname -s)"
[ "$os" = Linux ] || [ "$os" = Darwin ] || fail "Ringmaster runs on Linux and macOS only."
if [ "$os" = Darwin ]; then mac; fi

if [ "$os" = Linux ]; then
# the distro's package manager, and what node and git are called in it (the same match as core/setup/checks.mjs'
# packageManager: this runs before node is here to ask it).
# None of them takes -y (or --noconfirm): each lists what it adds, upgrades or removes and asks itself, after our yes.
# pacman takes -Syu: on a fresh machine its package lists are stale, and Arch doesn't support -Sy alone (a partial
# upgrade can leave the new package linked against libraries older than it needs), so it brings the system up to date too
. /etc/os-release 2>/dev/null || true
ids=" ${ID:-} ${ID_LIKE:-} "
pm="" install=""
case "$ids" in
  *" arch "*|*" manjaro "*|*" endeavouros "*) pm=pacman install="sudo pacman -Syu --needed" ;; # pacman lists the upgrade and asks itself
  *" debian "*|*" ubuntu "*) pm=apt install="sudo apt-get install" ;;
  *" fedora "*|*" rhel "*|*" centos "*) pm=dnf install="sudo dnf install" ;;
esac
pkg() { if [ "$1" = node ]; then echo "nodejs npm"; else echo "$1"; fi; } # the same names in all three

missing=()
node_ok || missing+=(node)
command -v git >/dev/null || missing+=(git)
if [ "${#missing[@]}" -gt 0 ]; then
  if command -v node >/dev/null && ! node_ok; then say "node $(node --version) is too old: Ringmaster needs node 20 or newer."; fi
  [ -n "$pm" ] || fail "Ringmaster needs ${missing[*]}. Install them with your package manager, then run this again."
  pkgs=""; for m in "${missing[@]}"; do pkgs="$pkgs $(pkg "$m")"; done
  cmd="$install$pkgs"
  if [ "$pm" = apt ]; then
    cmd="sudo apt-get update && $cmd"
    # Ubuntu 24.04's and Debian 12's own node is 18: when the distro's is too old, NodeSource's package (node 22, npm
    # with it) instead of the distro's nodejs and npm
    cand="$(apt-cache policy nodejs 2>/dev/null | sed -n 's/^ *Candidate: *\([0-9]*\).*/\1/p' | head -1)"
    if [[ " ${missing[*]} " == *" node "* ]] && [ -n "$cand" ] && [ "$cand" -lt 20 ]; then
      say "This distro's own node is $cand, and Ringmaster needs 20 or newer: NodeSource's package has node 22."
      # NodeSource's nodejs brings its own npm, and conflicts with the distro's npm (and the libnode it depends on): apt
      # stops on them, so they go first
      old=""
      for p in npm libnode-dev nodejs-doc; do
        st="$(dpkg-query -W -f='${Status}' "$p" 2>/dev/null || true)"
        if [[ "$st" == *"ok installed"* ]]; then old="$old $p"; fi
      done
      rm=""
      if [ -n "$old" ]; then
        # no -y: apt lists what goes with them (everything that depends on them) and asks itself; the list is said here too
        rm="sudo apt-get remove$old && "
        say "NodeSource's nodejs conflicts with the distro's$old, so the command removes $( [ "$old" = " npm" ] && echo it || echo them ) first."
        # shellcheck disable=SC2086
        gone="$(apt-get -s remove $old 2>/dev/null | sed -n 's/^Remv \([^ ]*\).*/\1/p' | tr '\n' ' ' || true)"
        if [ -n "$gone" ]; then say "Removing $( [ "$old" = " npm" ] && echo it || echo them ) removes these packages: ${gone% }. apt asks before it does."; fi
      fi
      # no -y here either: NodeSource's nodejs replaces the distro's, and apt removes every package that depends on the old
      # one (the distro's node-* libraries, eslint…); without -y it lists them and asks
      cmd="${rm}curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install nodejs"
      say "NodeSource's setup script first installs the packages it needs to add its repository (apt-transport-https, ca-certificates, curl, gnupg, and what they need) without asking. Then apt lists what it installs and removes for node, and asks before it does."
      [[ " ${missing[*]} " == *" git "* ]] && cmd="$cmd git"
    fi
  fi
  say "Ringmaster needs ${missing[*]}, and this machine doesn't have $( [ "${#missing[@]}" -gt 1 ] && echo them || echo it ). Your package manager installs $( [ "${#missing[@]}" -gt 1 ] && echo them || echo it ):"
  say ""
  say "    $cmd"
  say ""
  if [ "$pm" = pacman ]; then say "pacman -Syu also brings the whole system up to date: pacman lists every package it upgrades and asks before it does."; say ""; fi
  ask "Run it?" || fail "Run it yourself, then run this again."
  bash -c "$cmd" <"$tty"
  node_ok || fail "node 20 or newer still isn't on PATH (found: $(node --version 2>/dev/null || echo none)). Your distro's node may be too old: see https://nodejs.org for a newer one, then run this again."
  command -v git >/dev/null || fail "git still isn't on PATH."
fi
fi
dim "node $(node --version), $(git --version)"

# the checkout: this one, or a clone
here="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || true)"
if [ -n "$here" ] && [ -x "$here/bin/ringmaster" ] && git -C "$here" rev-parse --git-dir >/dev/null 2>&1; then
  dest="$here"
else
  dest="${RINGMASTER_DIR:-$HOME/Projects/ringmaster}"
  if [ -x "$dest/bin/ringmaster" ]; then
    dim "Using the checkout in $dest"
  else
    # curl … | bash has no checkout to run from: clone the public repo unless RINGMASTER_REPO names another
    RINGMASTER_REPO="${RINGMASTER_REPO:-https://github.com/iammattq/ringmaster}"
    say "Cloning Ringmaster into $dest"
    mkdir -p "$(dirname "$dest")"
    git clone --quiet "$RINGMASTER_REPO" "$dest"
  fi
fi

# the board's Claude Code skill (T377), so your own Claude can explain the board: copied once. A copy already there is
# left as it is, yours or an earlier one, so a rerun changes nothing and your edits stay
skill_src="$dest/skills/ringmaster-board/SKILL.md" skill_dir="$HOME/.claude/skills/ringmaster-board"
if [ -f "$skill_src" ]; then
  if [ ! -e "$skill_dir/SKILL.md" ]; then
    mkdir -p "$skill_dir" && cp "$skill_src" "$skill_dir/SKILL.md" && say "Added the board's skill for Claude Code: $skill_dir" \
      || say "Couldn't add the board's skill to $skill_dir (the setup goes on without it)"
  elif ! cmp -s "$skill_src" "$skill_dir/SKILL.md"; then
    dim "Left $skill_dir/SKILL.md as it is (it differs from this checkout's)"
  fi
fi

if [ -r "$tty" ]; then exec "$dest/bin/ringmaster" setup "$@" <"$tty"; fi
exec "$dest/bin/ringmaster" setup "$@"
