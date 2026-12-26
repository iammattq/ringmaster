#!/usr/bin/env bash
# Ringmaster's bootstrap: from a bare Linux machine or Mac to `ringmaster setup`, or (T1056) from a bare Linux computer
# to one that runs jobs for a Ringmaster on another computer.
#
#   curl -fsSL <this repo>/install.sh | RINGMASTER_REPO=<this repo> bash      or, in a checkout:   bash install.sh
#   curl -fsSL <this repo>/install.sh | bash -s -- --add                      add this computer to a Ringmaster elsewhere
#
# On a Linux computer with no Ringmaster yet it asks which of the two it is for; --add answers that. All of it is
# in one pair of braces, which bash reads to the end before it runs any of it: a download that is cut short runs nothing.
#
# On Linux it finds node and git, and when one is missing offers the distro's command for it (pacman, apt or dnf): it
# shows the command and runs it only after a yes (sudo asks for your password itself). On a Mac (T273) it does the same
# through Homebrew, for node, git 2.54 or newer, flock, bash and pnpm, offering Homebrew's own installer first when
# there's no Homebrew. Then it clones the repo (RINGMASTER_REPO, into RINGMASTER_DIR, default ~/Projects/ringmaster)
# unless it runs from a checkout already, and hands over to `ringmaster setup`, which checks the rest, installs and adds
# your first project.
# Stand-ins for the tests: INSTALL_TTY (the terminal the answers come from), INSTALL_BREW (where Homebrew may be when
# it isn't on PATH), INSTALL_ROOT (a folder that stands for this computer's `/` when it's added).
{
set -euo pipefail

tty="${INSTALL_TTY:-/dev/tty}"
say() { printf '%s\n' "$*"; }
dim() { if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then printf '\033[2m%s\033[0m\n' "$*"; else say "$*"; fi; }
# a yes from the keyboard: under `curl | bash` stdin is the script itself, so the answer comes from the terminal
ask() {
  local a=""
  if has_tty; then read -r -p "$1 [y/N] " a <"$tty" || true; else say "$1 [y/N] (no terminal to ask: no)"; fi
  case "$a" in y|Y|yes|Yes) return 0 ;; *) return 1 ;; esac
}
fail() { say "$*" >&2; exit 1; }
# whether anyone can answer: /dev/tty is always there to look at, and opens only with a terminal behind it
has_tty() { (: <"$tty") 2>/dev/null; }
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

# The distro's package manager, and what node and git are called in it (the same match as core/setup/checks.mjs'
# packageManager: this runs before node is here to ask it).
# None of them takes -y (or --noconfirm): each lists what it adds, upgrades or removes and asks itself, after our yes.
# pacman takes -Syu: on a fresh machine its package lists are stale, and Arch doesn't support -Sy alone (a partial
# upgrade can leave the new package linked against libraries older than it needs), so it brings the system up to date too
distro() {
  . "${INSTALL_ROOT:-}/etc/os-release" 2>/dev/null || true
  ids=" ${ID:-} ${ID_LIKE:-} "
  pm="" install=""
  case "$ids" in
    *" arch "*|*" manjaro "*|*" endeavouros "*) pm=pacman install="sudo pacman -Syu --needed" ;; # pacman lists the upgrade and asks itself
    *" debian "*|*" ubuntu "*) pm=apt install="sudo apt-get install" ;;
    *" fedora "*|*" rhel "*|*" centos "*) pm=dnf install="sudo dnf install" ;;
  esac
}
pkg() { if [ "$1" = node ]; then echo "nodejs npm"; else echo "$1"; fi; } # the same names in all three

# the major version of the distro's own node, or nothing where apt never fetched its lists
# (LC_ALL=C: apt says Candidate in the person's own language)
apt_node() { LC_ALL=C apt-cache policy nodejs 2>/dev/null | sed -n 's/^ *Candidate: *\([0-9]*\).*/\1/p' | head -1; }

# On apt: Ubuntu 24.04's and Debian 12's own node is 18. When the distro's is too old, says so and leaves the command for
# NodeSource's package (node 22, npm with it) in `source_cmd`; when it isn't, says nothing and is false.
# `node_source again` is also true where a run before this one added NodeSource and stopped there: then only its package is left
node_source() {
  local cand old="" rm="" gone p st there=0
  cand="$(apt_node)"
  [ -n "$cand" ] || return 1
  if [ "$cand" -lt 20 ]; then
    say "This distro's own node is $cand, and Ringmaster needs 20 or newer: NodeSource's package has node 22."
  elif [ "${1:-}" = again ] && LC_ALL=C apt-cache policy nodejs 2>/dev/null | grep '^ *Candidate: .*nodesource' >/dev/null; then
    there=1
    say "NodeSource is already one of this computer's package sources, so node $cand comes from there, with npm in it."
  else
    return 1
  fi
  # NodeSource's nodejs brings its own npm, and conflicts with the distro's npm (and the libnode it depends on): apt
  # stops on them, so they go first
  for p in npm libnode-dev nodejs-doc; do
    st="$(dpkg-query -W -f='${Status}' "$p" 2>/dev/null || true)"
    if [[ "$st" == *"ok installed"* ]]; then old="$old $p"; fi
  done
  if [ -n "$old" ]; then
    # no -y: apt lists what goes with them (everything that depends on them) and asks itself; the list is said here too
    rm="sudo apt-get remove$old && "
    say "NodeSource's nodejs conflicts with the distro's$old, so the command removes $( [ "$old" = " npm" ] && echo it || echo them ) first."
    # shellcheck disable=SC2086
    gone="$(apt-get -s remove $old 2>/dev/null | sed -n 's/^Remv \([^ ]*\).*/\1/p' | tr '\n' ' ' || true)"
    if [ -n "$gone" ]; then say "Removing $( [ "$old" = " npm" ] && echo it || echo them ) removes these packages: ${gone% }. apt may ask first."; fi
  fi
  if [ "$there" = 1 ]; then source_cmd="${rm}sudo apt-get install nodejs"; return 0; fi
  # no -y here either: NodeSource's nodejs replaces the distro's, and apt removes every package that depends on the old
  # one (the distro's node-* libraries, eslint…); without -y it lists them and asks
  source_cmd="${rm}curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install nodejs"
  say "NodeSource's setup script first installs the packages it needs to add its repository (apt-transport-https, ca-certificates, curl, gnupg, and what they need) without asking. Then apt lists what it installs and removes for node, and may ask first."
}

# Which of the two this computer is for: 0 is the setup, the default, 1 is adding it to a Ringmaster elsewhere
wants_adding() {
  local a i
  say "What is this computer for?"
  say ""
  say "  1  Set up Ringmaster here"
  say "  2  Add this computer to my Ringmaster: it's on another computer, and this one runs tests and builds for it"
  say ""
  for i in 1 2 3; do
    a=""; read -r -p "1 or 2? [1] " a <"$tty" || true
    case "$a" in ""|1) say ""; return 1 ;; 2) say ""; return 0 ;; esac
    say "Type 1 or 2."
  done
  fail "Nothing on this computer has changed. Run this again when you know."
}

# --- adding this computer to a Ringmaster on another one (T1056), Linux only --------------------------------------------
# Ringmaster's jobs run here as logins of their own, which find nothing in a person's home: so every program below has to
# be there for every user, from the system's own folders. INSTALL_ROOT is the tests' stand-in for this computer's `/`.

SAME="Nothing on this computer has changed."
AGAIN="Then run this again: it goes on from where it stopped."

# there for every user: in the system's folders (add_computer's PATH), and not a link into somebody's home, as nvm's is
for_all() {
  local at
  at="$(command -v "$1")" && at="$(readlink -f "$at")" || return 1
  case "$at" in "${HOME:-/root}"/*|"$root"/home/*|"$root"/root/*) return 1 ;; esac
}
# <version> <major> <minor>: that one or newer
at_least() {
  local major="${1%%.*}" minor="${1#*.}"; minor="${minor%%.*}"
  [[ $major =~ ^[0-9]+$ && $minor =~ ^[0-9]+$ ]] && { [ "$major" -gt "$2" ] || { [ "$major" -eq "$2" ] && [ "$minor" -ge "$3" ]; }; }
}
# from `/`, where no project's settings and nobody's home are read
pnpm_version() { (cd / && pnpm --version </dev/null 2>/dev/null) || true; }
pnpm_good() { for_all pnpm && at_least "$(pnpm_version)" 10 0; } # any from 10 on works (docs/install.md)
tailscale_version() { tailscale version 2>/dev/null | sed -n 1p || true; }
tailscale_good() { for_all tailscale && at_least "$(tailscale_version)" 1 96; } # what core/join/join.sh asks for

and_list() { # Node, Git and pnpm
  local out="$1"; shift
  while [ $# -gt 0 ]; do if [ $# = 1 ]; then out="$out and $1"; else out="$out, $1"; fi; shift; done
  printf '%s' "$out"
}

# shown <command>…: shows them and asks, and a no ends it
shown() {
  local c these=it; if [ $# -gt 1 ]; then these=these; fi
  say ""; for c in "$@"; do say "    $c"; done; say ""
  ask "Run $these?" || fail "Run $(them $#) yourself. $AGAIN"
}
# each command until one fails. From `/`: npm reads the settings of the folder it is in, and in a home folder those are
# the person's. pipefail: a script that couldn't be downloaded is a failure, not an empty script that ran
run_each() { local c; for c in "$@"; do (cd / && exec bash -o pipefail -c "$c") <"$tty" || return 1; done; }
offer() { shown "$@"; run_each "$@"; }
# the same commands without sudo, for root on a computer that has none
as_admin() { if [ "$no_sudo" = 1 ]; then printf '%s' "$1" | sed 's/sudo \(-[EH] \)\{0,1\}//g'; else printf '%s' "$1"; fi; }

# What's missing here for every user, into `labels`, and the packages it's in, into `pkgs` (node's apart: node_missing).
# What core/join/join.sh needs, and what jobs need: Node, Git and pnpm
missing_here() {
  local c label pkg
  labels=() pkgs="" node_missing=0 new_ssh=0
  if ! { for_all node && node_ok; }; then node_missing=1; labels+=("Node"); fi
  while read -r c label pkg; do
    case "$pm:$pkg" in pacman:openssh-server) pkg=openssh ;; dnf:iproute2) pkg=iproute ;; dnf:passwd) pkg=shadow-utils ;; pacman:passwd) pkg=shadow ;; esac
    if for_all "$c" && ! { [ "$c" = sshd ] && ssh_half; }; then continue; fi
    if [ "$c" = sshd ]; then label="an SSH server"; if ! { ssh_half && ssh_on; }; then new_ssh=1; fi; fi
    labels+=("$label"); pkgs="$pkgs $pkg"
  done <<'LIST'
git Git git
curl curl curl
sshd ssh openssh-server
nft nftables nftables
ip iproute2 iproute2
useradd useradd passwd
setpriv setpriv util-linux
LIST
  # npm puts pnpm in on apt, and comes with node in every other case
  if [ "$pm" = apt ] && [ "$node_missing" = 0 ] && ! pnpm_good && ! for_all npm; then labels+=("npm"); pkgs="$pkgs npm"; fi
  # Debian and Ubuntu have no pnpm package, and Fedora's Tailscale and theirs can be older than 1.96: those come after
  if [ "$pm" != apt ] && ! { for_all pnpm && { [ "$node_missing" = 1 ] || pnpm_good; }; }; then labels+=("pnpm"); pkgs="$pkgs pnpm"; fi
  if [ "$pm" = pacman ] && ! tailscale_good; then labels+=("Tailscale"); pkgs="$pkgs tailscale"; fi
}

# A newly installed SSH server is turned on by apt, and at the next start by dnf. Ringmaster runs its own, so while it goes
# in its service is masked (nothing can start it), and after that it's left off. Runs at the end whatever happened.
# On apt the package turns SSH on as it's configured, its last step, which a stopped install leaves for whoever finishes
# it: so there the mask stays until dpkg says the package is whole. $ssh_kept, a file of this person's own, says that the
# mask is this installer's, for the next run. It's made before the mask, so it's there after a kill or a power cut too.
# A mask with no such file is the person's own, and is left as it is. $ssh_units are the ones this may change
ssh_masked="" ssh_units=""
ssh_status() { if [ "$pm" = apt ]; then dpkg-query -W -f='${Status}' openssh-server 2>/dev/null || true; fi; }
ssh_whole() { [[ "$(ssh_status)" == *" ok installed" ]]; }
# unpacked and not configured, or stopped on the way
ssh_half() { case "$(ssh_status)" in *" unpacked"|*" half-"*) ;; *) return 1 ;; esac; }
# a server of the person's own, whose update stopped halfway, is on already: finishing it turns nothing new on
ssh_on() { systemctl is-enabled -q "${ssh_units%% *}" 2>/dev/null || systemctl is-enabled -q "${ssh_units##* }" 2>/dev/null; }
is_masked() { [ "$(readlink "$root/etc/systemd/system/$1" 2>/dev/null)" = /dev/null ]; }
ssh_held() { is_masked "${ssh_units%% *}" || is_masked "${ssh_units##* }"; }
ssh_left_off() {
  [ -n "$ssh_masked" ] || return 0
  local u units="$ssh_masked"; ssh_masked=""
  if [ "$pm" = apt ] && ! ssh_whole; then
    # stopped before the mask went on: nothing to keep
    if ! ssh_held; then rm -f "$ssh_kept"; return 0; fi
    say "This computer's SSH server isn't fully installed, so its service stays masked: nothing can start it, even if the install is finished another way. Run this again, and it finishes the install and takes the mask off. To take it off yourself: $(as_admin "sudo systemctl unmask $units")"
    return 0
  fi
  # shellcheck disable=SC2086
  if bash -c "$(as_admin "sudo systemctl unmask $units")"; then rm -f "$ssh_kept"; else say "Couldn't undo the mask on this computer's own SSH. To do it: $(as_admin "sudo systemctl unmask $units")"; fi
  for u in $units; do
    bash -c "$(as_admin "sudo systemctl disable $u")" >/dev/null 2>&1 && continue
    # not there when the install failed, and then there's nothing to say
    if systemctl is-enabled -q "$u" 2>/dev/null; then say "Couldn't keep this computer's own SSH off: it can start with the computer. To turn it off: sudo systemctl disable $u"; fi
  done
}

packages() {
  local cmds=() c units="" left=0
  ssh_units="ssh.service ssh.socket"; if [ "$pm" = dnf ]; then ssh_units="sshd.service sshd.socket"; fi
  missing_here
  if [ -e "$ssh_kept" ]; then
    # a run that stopped halfway. It says when it masked the first one alone
    if [ "$(cat "$ssh_kept")" = "${ssh_units%% *}" ]; then ssh_units="${ssh_units%% *}"; fi
    if ssh_on; then new_ssh=0 # the person has turned SSH on since: theirs now, whatever is still masked
    elif ssh_held; then left=1; fi
    if [ "$left" = 0 ]; then rm -f "$ssh_kept"; fi
  elif is_masked "${ssh_units%% *}"; then new_ssh=0 # their own mask: the install can't turn SSH on
  elif is_masked "${ssh_units##* }"; then ssh_units="${ssh_units%% *}"; fi
  if [ "${#labels[@]}" = 0 ]; then
    [ "$left" = 1 ] || return 0
    units="$ssh_units"
    say "The last run stopped with this computer's own SSH masked, so that nothing could start it. Its install is finished now. This takes the mask off and leaves SSH off:"
    cmds=("$(as_admin "sudo systemctl unmask $units")" "$(as_admin "sudo systemctl disable $units")")
    shown "${cmds[@]}"
    ssh_masked="$units"
    run_each "${cmds[@]}" || fail "That didn't finish. When you know why, run this again: it goes on from where it stopped."
    ssh_masked=""; rm -f "$ssh_kept"
    return 0
  fi
  if command -v node >/dev/null && ! node_ok; then say "node $(node --version) is too old: Ringmaster needs node 20 or newer."; fi
  # RHEL and CentOS have no pnpm package, so dnf is only Fedora's here
  case "$pm:$ids" in :*|*" rhel "*|*" centos "*) fail "This computer needs $(and_list "${labels[@]}"), for every user of it, and Ringmaster can't install $(them ${#labels[@]}) on this kind of Linux. Install $(them ${#labels[@]}) yourself. $AGAIN" ;; esac
  if [ "$pm" = apt ]; then
    c="sudo apt-get update"
    # without the lists nothing says that the distro's node is too old, and that one would go in
    if [ "$node_missing" = 1 ] && [ -z "$(apt_node)" ]; then
      say "apt hasn't fetched its package list yet, and Ringmaster needs it to choose the right Node. This fetches it and installs nothing:"
      offer "$(as_admin "$c")" || fail "apt couldn't fetch its list. When you know why, run this again: it goes on from where it stopped."
    fi
    if [ "$node_missing" = 1 ] && node_source again; then
      if [ -n "$pkgs" ]; then cmds+=("$c && $install$pkgs"); fi
      cmds+=("$source_cmd")
    else
      if [ "$node_missing" = 1 ]; then pkgs=" $(pkg node)$pkgs"; fi
      cmds+=("$c && $install$pkgs")
    fi
  else
    if [ "$node_missing" = 1 ]; then pkgs=" $(pkg node)$pkgs"; fi
    cmds+=("$install$pkgs")
  fi
  say "This computer needs $(and_list "${labels[@]}"), for every user of it. Your package manager installs $(them ${#labels[@]}):"
  if [ "$left" = 1 ] || { [ "$new_ssh" = 1 ] && [ "$pm" != pacman ]; }; then
    units="$ssh_units"
    cmds=("sudo systemctl mask $units" "${cmds[@]}" "sudo systemctl unmask $units" "sudo systemctl disable $units")
    say "The systemctl commands keep this computer's own SSH off, which the install would turn on. Ringmaster runs its own."
  fi
  if [ "$pm" = pacman ]; then say "pacman -Syu also brings the whole system up to date: pacman lists every package it upgrades and asks before it does."; fi
  for c in "${!cmds[@]}"; do cmds[c]="$(as_admin "${cmds[c]}")"; done
  shown "${cmds[@]}"
  ssh_masked="$units"
  if [ -n "$units" ]; then { mkdir -p "$(dirname "$ssh_kept")" && echo "$units" >"$ssh_kept"; } || fail "Couldn't write $ssh_kept, where this keeps track of what it does to SSH. $AGAIN"; fi
  run_each "${cmds[@]}" || fail "That didn't finish. When you know why, run this again: it goes on from where it stopped."
  ssh_masked=""; rm -f "$ssh_kept"
  hash -r
}

# Arch keeps only the newest kernel's modules, so after an update the running one can load no more of them: Tailscale and
# the firewall both need some
restart_first() {
  [ "$pm" = pacman ] || return 0
  local all="$root/usr/lib/modules" k
  [ ! -d "$all/$(uname -r)" ] || return 0
  for k in "$all"/*/; do
    [ ! -d "$k" ] || fail "The last system update brought a new kernel, so this computer has to restart before it goes on. Restart it, then run this again: it goes on from where it stopped."
  done
}

# pnpm on Debian and Ubuntu, which have no package for it: from npm's registry, into /usr/local for every user. This runs as
# root, so --ignore-scripts: nothing in the package runs while it goes in, and it doesn't need to. The registry and the
# prefix are named because a person's own npm settings can say others, which sudo's npm reads too
pnpm_from_npm() {
  if [ "$pm" != apt ] || pnpm_good; then return 0; fi
  local v; v="$(if for_all pnpm; then pnpm_version; fi)"
  if [ -n "$v" ]; then say "pnpm $v is too old: Ringmaster needs 10 or newer."; fi
  say "This computer needs pnpm, for every user of it. $(if [[ $ids == *" ubuntu "* ]]; then echo Ubuntu; else echo Debian; fi) has no package for it, so it comes from npm's registry (registry.npmjs.org) and goes in /usr/local. npm doesn't ask again:"
  offer "$(as_admin "sudo -H npm install -g --ignore-scripts --registry=https://registry.npmjs.org/ --prefix=/usr/local pnpm@12")" || fail "npm couldn't install pnpm. When you know why, run this again: it goes on from where it stopped."
  hash -r
}

# Each program again, after the installs: one in /usr/local/bin that is too old hides the new one for every user
still_missing() {
  missing_here
  if [ "$pm" = apt ] && ! pnpm_good; then labels+=(pnpm); fi
  [ "${#labels[@]}" -gt 0 ] || return 0
  local l c label; l="$(and_list "${labels[@]}")"
  for c in node pnpm tailscale; do
    label="$c"; if [ "$c" = node ]; then label=Node; elif [ "$c" = tailscale ]; then label=Tailscale; fi
    if [[ " ${labels[*]} " == *" $label "* ]] && command -v "$c" >/dev/null; then
      fail "$(command -v "$c") is still first for every user here, and it's too old or doesn't run for them. Remove or update it. $AGAIN"
    fi
  done
  fail "This computer still doesn't have $l for every user. $AGAIN"
}

# what Tailscale says it is doing: Running, NeedsLogin, Stopped…, or nothing when its service doesn't answer
tailscale_state() {
  { tailscale status --json --peers=false 2>/dev/null || true; } | node -e 'let s = ""; process.stdin.on("data", d => s += d).on("end", () => { try { console.log(String(JSON.parse(s).BackendState ?? "")); } catch {} })'
}
# …once it has made up its mind: up to 15 seconds after a start or a sign-in
tailscale_settled() {
  local i
  for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
    state="$(tailscale_state)"
    case "$state" in ""|NoState|Starting) sleep 1 ;; *) return 0 ;; esac
  done
}

on_tailscale() {
  local v state=""
  if ! tailscale_good; then
    v="$(if for_all tailscale; then tailscale_version; fi)"
    if [ -n "$v" ]; then say "Tailscale $v is too old: Ringmaster needs 1.96 or newer. Tailscale's own installer updates it."
    else say "This computer needs Tailscale: Ringmaster only reaches computers over it. Tailscale's own installer puts it in and starts it."; fi
    say "It adds Tailscale's package source and installs from it. It doesn't ask again:"
    offer "curl -fsSL https://tailscale.com/install.sh | sh" || fail "Tailscale's installer didn't finish. When you know why, run this again: it goes on from where it stopped."
    hash -r
    tailscale_good || fail "Tailscale 1.96 or newer still isn't here for every user (found: $(command -v tailscale || echo none) $(tailscale_version)). $AGAIN"
    tailscale_settled
  fi
  state="$(tailscale_state)"
  if [ -z "$state" ]; then
    say "Tailscale is installed, but its service isn't running. This starts it, now and whenever this computer starts:"
    offer "$(as_admin "sudo systemctl enable --now tailscaled")" || fail "Tailscale's service didn't start. sudo systemctl status tailscaled says why. $AGAIN"
  fi
  tailscale_settled
  case "$state" in NeedsLogin|Stopped)
    if [ "$state" = NeedsLogin ]; then say "This computer isn't signed in to Tailscale. This shows a link: open it, and sign in with the account your Ringmaster's computer uses."
    else say "Tailscale is off on this computer. This turns it on:"; fi
    offer "$(as_admin "sudo tailscale up")" || fail "Tailscale didn't sign in. $AGAIN"
    tailscale_settled ;;
  esac
  case "$state" in
    Running) ;;
    NeedsMachineAuth) fail "Your Tailscale network approves each new computer. Approve this one at https://login.tailscale.com/admin/machines. $AGAIN" ;;
    *) fail "Tailscale isn't running here yet. sudo tailscale status says why. $AGAIN" ;;
  esac
}

# --- finding the Ringmaster ---

# This network's other computers, from Tailscale: one a line, `kind online name address`. `own` is signed in to the same
# account as this one, `tagged` belongs to the network and not to a person, `other` is somebody else's in it. A computer
# shared from another network isn't in the list at all: it can't be asked, picked or typed
network() {
  { tailscale status --json 2>/dev/null || true; } | node -e '
    let text = ""; process.stdin.on("data", d => text += d).on("end", () => {
      let s; try { s = JSON.parse(text); } catch { return; }
      const bare = n => String(n ?? "").replace(/\.$/, "").toLowerCase(), ours = bare(s.Self?.DNSName).replace(/^[^.]*/, "");
      if (!/^(\.[a-z0-9-]+)+$/.test(ours)) return;
      for (const p of Object.values(s.Peer ?? {})) {
        const name = bare(p.DNSName), address = (p.TailscaleIPs ?? []).find(a => /^100\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(a));
        if (p.ShareeNode || p.AltSharerUserID || !address || !name.endsWith(ours) || !/^[a-z0-9-]+$/.test(name.slice(0, -ours.length))) continue;
        console.log([p.Tags?.length ? "tagged" : p.UserID === s.Self.UserID ? "own" : "other", p.Online ? "on" : "off", name, address].join(" "));
      }
    });' | LC_ALL=C sort -k3
}

# curl to a computer's board, as core/join/join.sh's board() does: over HTTPS only, to the address Tailscale gave with the
# certificate checked against the name, past any proxy and the person's own curl settings, following nothing
board() { local host="$1" to="$2"; shift 2; curl -q -s --noproxy '*' --proto =https --resolve "$host:443:$to" "$@"; }

# what <name> <address> says about taking new computers: 2 is yes, `closed` not now, nothing when it isn't a Ringmaster
# (or an old one); false when nothing answers. It's a HEAD, which adds nothing there. A board can take a while over its
# first answer, as it looks its line up on GitHub; a computer with no board is known in 5 seconds
JOINS=2 # core/join/ask.mjs's
takes() {
  local head
  head="$(board "$1" "$2" -I --connect-timeout 5 --max-time 30 "https://$1/join" 2>/dev/null | head -c 16384 | tr -d '\r')" || return 1
  printf '%s\n' "$head" | awk 'tolower($1) == "x-ringmaster-join:" && $2 ~ /^[a-z0-9]+$/ { print $2; exit }'
}

short() { printf '%s' "${1%%.*}"; }

# Finds it, into `host`, `to` and `answer`. This person's own computers are asked by themselves. A Ringmaster computer can
# also have a Tailscale tag, and then nothing says it is theirs: so with none of their own, they pick it, and only that one
# is asked. One of their own that can't add a computer now may be an old one: it never hides the tagged ones
find_ringmaster() {
  local kind online name address i=0 n found=() others=() names=() tagged=() all
  all="$(network)"
  [ -n "$all" ] || fail "This computer's Tailscale network has no other computer in it. Sign in with the account your Ringmaster's computer uses: sudo tailscale login. $AGAIN"
  say ""
  say "Looking for your Ringmaster on Tailscale…"
  while read -r kind online name address; do
    [ "$online" = on ] || continue
    if [ "$kind" = tagged ]; then tagged+=("$name $address"); fi
    if [ "$kind" = own ]; then
      i=$((i + 1))
      # all at once: most computers have no board
      { answer="$(takes "$name" "$address")" && [ -n "$answer" ] && echo "$name $address $answer" >"$tmp/found-$i"; } </dev/null &
    fi
  done <<<"$all"
  wait
  n=$i
  for ((i = 1; i <= n; i++)); do
    [ -s "$tmp/found-$i" ] || continue
    read -r name address answer <"$tmp/found-$i"
    if [ "$answer" = "$JOINS" ]; then found+=("$name $address $answer"); else others+=("$name $address $answer"); names+=("$(short "$name")"); fi
  done
  # the only one there is: join_ringmaster says why it can't
  if [ "${#found[@]}" = 0 ] && [ "${#others[@]}" = 1 ] && [ "${#tagged[@]}" = 0 ]; then found=("${others[0]}"); fi
  if [ "${#found[@]}" = 1 ]; then
    read -r host to answer <<<"${found[0]}"
    say "✓ Found it: $(short "$host")"
  elif [ "${#found[@]}" -gt 1 ]; then
    say "More than one of your computers runs Ringmaster. Which one is this computer for?"
    pick "" "${found[@]}"
  elif [ "${#others[@]}" -gt 0 ]; then
    say "Ringmaster is on $(and_list "${names[@]}"), but can't add a computer from there right now."
    say ""
    say "Which computer is your board on? The board says it: Settings, Computers, Add a computer."
    pick "$all" "${others[@]}" ${tagged[@]+"${tagged[@]}"}
  else
    say "It didn't show up by itself. That's normal when its computer has a Tailscale tag."
    say ""
    say "Which computer is your board on? The board says it: Settings, Computers, Add a computer."
    pick "$all" ${tagged[@]+"${tagged[@]}"}
  fi
}

# pick <the network's list, when a name can be typed too> <"name address">…: asks until one of them is a Ringmaster
pick() {
  local typed="$1" a i line name address online try; shift
  if [ $# -gt 0 ]; then say ""; i=0; for line in "$@"; do i=$((i + 1)); say "  $i  $(short "$line")"; done; fi
  say ""
  for try in 1 2 3 4 5; do
    a="" name="" address="" online=on
    if [ $# = 0 ]; then line="Type its name: "; elif [ -n "$typed" ]; then line="Its number, or its name: "; else line="Its number: "; fi
    read -r -p "$line" a <"$tty" || break
    a="$(printf '%s' "$a" | tr '[:upper:]' '[:lower:]' | tr -d ' ')"; a="${a%.}"
    if [[ $a =~ ^[0-9]{1,3}$ ]] && [ "$((10#$a))" -ge 1 ] && [ "$((10#$a))" -le $# ]; then
      i="$((10#$a))"; read -r name address _ <<<"${!i}"
    elif [ -n "$typed" ] && [[ $a =~ ^[a-z0-9.-]+$ ]]; then
      # a short name or the whole one, of a computer in this network: nothing else is looked up
      read -r online name address <<<"$(printf '%s\n' "$typed" | awk -v a="$a" '{ short = $3; sub(/\..*/, "", short) } $3 == a || short == a { print $2, $3, $4; exit }')" || true
      if [ -z "$name" ]; then say "No computer called $a is on your Tailscale network. Check the name on your board."; continue; fi
    fi
    if [ -z "$name" ]; then
      if [ $# = 0 ]; then say "Type the name your board shows."; else say "Type a number from 1 to $#$(if [ -n "$typed" ]; then echo ", or the name your board shows"; fi)."; fi
    elif [ "$online" != on ]; then
      say "$(short "$name") isn't on Tailscale right now. Turn it on, then type its name again."
    elif ! answer="$(takes "$name" "$address")"; then
      say "Nothing on $(short "$name") answers as a board. If it's the right one, check that Ringmaster is running there and that your Tailscale rules let this computer reach it."
    elif [ -z "$answer" ]; then
      say "$(short "$name") answers, but not as a Ringmaster that takes new computers. If your board is on it, update Ringmaster there."
    else
      host="$name" to="$address"; return
    fi
  done
  fail "No Ringmaster was picked, so this computer wasn't added. $AGAIN"
}

# --- its line, and what that downloads ---

# <a file with /join's page>: `commit checksum key`, when the page has exactly one line and that is, whole, the one
# core/join/line.mjs makes for $host. Nothing the page says is run or passed on but those three, and none of them can hold
# a space or a quote
line_parts() {
  node -e '
    const [file, host] = process.argv.slice(1), page = require("fs").readFileSync(file, "utf8");
    const pres = [...page.matchAll(/<pre id="line">([^<]*)<\/pre>/g)];
    if (pres.length !== 1 || page.split("id=\"line\"").length !== 2) process.exit(1);
    const line = pres[0][1].replace(/&#(34|38|39|60|62);/g, (_, n) => String.fromCharCode(n)), q = "\x27";
    const literal = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const m = new RegExp("^" + [
      literal("bash -c " + q + "f=$(mktemp) && curl -fsSL https://raw.githubusercontent.com/iammattq/ringmaster/"), "([0-9a-f]{40})",
      literal("/core/join/join.sh -o \"$f\" && echo \""), "([0-9a-f]{64})", literal("  $f\" | sha256sum -c && bash \"$f\" " + host + " \""),
      "(ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43})", literal("\"" + q),
    ].join("") + "$").exec(line);
    if (!m) process.exit(1);
    console.log(m[1], m[2], m[3]);' "$1" "$host"
}

# The public repo's own commits a line may name: its five newest releases and its main, as core/join/line.mjs's
# publicCommits takes them from `git ls-remote`. GitHub also serves a fork's commits under the repo's address, so the
# address alone doesn't say whose script it is. Signed out, with none of this person's git settings
public_commits() {
  (cd "$tmp" && unset GIT_CONFIG_COUNT GIT_CONFIG_PARAMETERS GIT_DIR GIT_SSL_NO_VERIFY && GIT_TERMINAL_PROMPT=0 GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -c credential.helper= ls-remote https://github.com/iammattq/ringmaster 2>/dev/null) | node -e '
    let text = ""; process.stdin.on("data", d => text += d).on("end", () => {
      const refs = new Map(text.split("\n").map(l => l.split("\t")).filter(([c, r]) => /^[0-9a-f]{40}$/.test(c) && r).map(([c, r]) => [r, c]));
      const tags = [...refs.keys()].filter(r => /^refs\/tags\/v\d+\.\d+\.\d+$/.test(r)).sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
      for (const c of new Set([...tags.slice(0, 5).map(r => refs.get(r + "^{}") ?? refs.get(r)), refs.get("refs/heads/main")])) if (c) console.log(c);
    });'
}

join_ringmaster() {
  local studio host="" to="" answer="" status commits commit sum type key
  find_ringmaster
  studio="$(short "$host")"
  # join.sh asks this again, just before it changes anything
  case "$answer" in
    "$JOINS") ;;
    closed) fail "$studio can't add a computer right now. On your board, open Settings: under Computers, it says what to fix. $AGAIN" ;;
    *) fail "$studio's Ringmaster and this installer are from different versions. Update Ringmaster on $studio. $AGAIN" ;;
  esac
  # the page is only read: into a file, cut at 256 KB, and only when it's a plain 200
  board "$host" "$to" -D "$tmp/head" --max-time 120 "https://$host/join?for=linux" 2>/dev/null | head -c 262145 >"$tmp/page" || true
  status="$(sed -n '1s/^HTTP\/[0-9.]* \([0-9][0-9][0-9]\).*/\1/p' "$tmp/head" 2>/dev/null || true)"
  [ -n "$status" ] || fail "$studio stopped answering. $AGAIN"
  if [ "$status" != 200 ] || [ "$(wc -c <"$tmp/page")" -gt 262144 ] || ! line_parts "$tmp/page" >"$tmp/parts"; then
    fail "$studio didn't give a line this installer can read, so nothing from it was run. To see why, open Settings on your board, press Add a computer, then \"Use a line made for this board\": it shows the reason. If it shows a line, update Ringmaster on $studio. $AGAIN"
  fi
  read -r commit sum type key <"$tmp/parts"; key="$type $key"
  commits="$(public_commits)" && [ -n "$commits" ] || fail "Can't reach Ringmaster's public repo on GitHub. Check that this computer is online. $AGAIN"
  [[ $'\n'"$commits"$'\n' == *$'\n'"$commit"$'\n'* ]] || fail "$studio's line isn't from one of Ringmaster's latest releases, so it wasn't run. Update Ringmaster on $studio. $AGAIN"
  curl -q -fsSL --proto '=https' --max-time 60 "https://raw.githubusercontent.com/iammattq/ringmaster/$commit/core/join/join.sh" -o "$tmp/join.sh" 2>/dev/null || fail "Can't download Ringmaster's script from GitHub. Check that this computer is online. $AGAIN"
  [ "$(sha256sum <"$tmp/join.sh" | cut -d' ' -f1)" = "$sum" ] || fail "The script from GitHub isn't the one $studio expects, so it wasn't run. Try once more. If it says this again, don't add this computer yet."
  say ""
  # the rest is join.sh's: it shows the Ringmaster's whole name, says what it will change and asks. Then the code
  bash "$tmp/join.sh" "$host" "$key" <"$tty"
}

# whatever happens: the SSH service unmasked, and this run's own folder gone
tmp=""
add_ends() { ssh_left_off; if [ -n "$tmp" ]; then rm -rf "$tmp"; fi; }

add_computer() {
  root="${INSTALL_ROOT:-}" no_sudo=0 ssh_kept="${HOME:-/root}/.local/state/ringmaster/ssh-masked"
  umask 022
  # what every user finds, in the order they do: nothing from this person's PATH
  PATH="$root/usr/local/bin:$root/usr/bin:$root/bin:$root/usr/local/sbin:$root/usr/sbin:$root/sbin"; export PATH; hash -r
  [ -d "$root/run/systemd/system" ] || fail "This computer doesn't run systemd, and Ringmaster needs it. $SAME"
  if ! command -v sudo >/dev/null; then
    [ "$(id -u)" = 0 ] || fail "This computer has no sudo, and Ringmaster asks for the admin password with it. Install sudo, then run this again. $SAME"
    no_sudo=1
  fi
  distro
  say "This adds a computer to your Ringmaster, so it can run tests and builds for it. Each step shows what it changes, and waits for your yes."
  say ""
  trap add_ends EXIT
  tmp="$(mktemp -d)"
  # an empty settings file for every curl from here on, the ones inside NodeSource's and Tailscale's scripts too: what they
  # download runs as root, and this person's own .curlrc could turn the certificate check off
  : >"$tmp/.curlrc"; export CURL_HOME="$tmp"
  restart_first
  packages
  restart_first
  pnpm_from_npm
  still_missing
  on_tailscale
  say "✓ This computer has what it needs"
  join_ringmaster
}

main() {
say ""
say "   ( )  R i n g m a s t e r"
say ""
os="$(uname -s)"
[ "$os" = Linux ] || [ "$os" = Darwin ] || fail "Ringmaster runs on Linux and macOS only."

add=0
if [ "${1:-}" = --add ]; then
  add=1; shift
  [ $# = 0 ] || fail "--add takes nothing after it."
  [ "$os" = Linux ] || fail "An added Mac gets no jobs yet, so this stops here. Nothing on this Mac has changed."
  has_tty || fail "Adding a computer asks you things on the way, so run this in a terminal. Nothing on this computer has changed."
fi
# where this script is, when it's in a checkout, and where a clone goes
here="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || true)"
dest="${RINGMASTER_DIR:-$HOME/Projects/ringmaster}"
if [ "$add" = 0 ] && [ "$os" = Linux ] && has_tty && [ ! -x "$here/bin/ringmaster" ] && [ ! -x "$dest/bin/ringmaster" ] \
  && [ ! -e "${RINGMASTER_HARNESS:-$HOME/.local/share/ringmaster}/current" ] && wants_adding; then add=1; fi
if [ "$add" = 1 ]; then add_computer; exit; fi

if [ "$os" = Darwin ]; then mac; fi

if [ "$os" = Linux ]; then
distro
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
    if [[ " ${missing[*]} " == *" node "* ]] && node_source; then
      cmd="$source_cmd"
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
if [ -n "$here" ] && [ -x "$here/bin/ringmaster" ] && git -C "$here" rev-parse --git-dir >/dev/null 2>&1; then
  dest="$here"
elif [ -x "$dest/bin/ringmaster" ]; then
  dim "Using the checkout in $dest"
else
  # curl … | bash has no checkout to run from: clone the public repo unless RINGMASTER_REPO names another
  RINGMASTER_REPO="${RINGMASTER_REPO:-https://github.com/iammattq/ringmaster}"
  say "Cloning Ringmaster into $dest"
  mkdir -p "$(dirname "$dest")"
  git clone --quiet "$RINGMASTER_REPO" "$dest"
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

if has_tty; then exec "$dest/bin/ringmaster" setup "$@" <"$tty"; fi
exec "$dest/bin/ringmaster" setup "$@"
}

main "$@"
exit
}
