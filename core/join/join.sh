#!/bin/bash
# Ringmaster on a computer that runs jobs for another one (T986): what the line from `ringmaster join-line` downloads,
# checks and runs there. This one file is all the check covers, so every file it writes is in here and it downloads
# nothing: a missing program is named, never installed.
#
#   join.sh <studio's Tailscale name> <studio's SSH key>   check, ask, then set up Ringmaster's own SSH server
#   sudo ringmaster-computer remove                        undo all of it (this script, kept on the computer)
#
# Inside: `setup` (the part that needs the admin password) and `start` (what launchd runs on a Mac).
#
# The server is the system's own sshd, a second copy on port 2222 that listens on the Tailscale address alone. It takes a
# key only, from studio's address only, and only for logins named rm-*. A login needs a file in $DIR/keys, and
# none is written here: until a project is approved nobody can log in, studio included. (Approving is T987, logins T988.)
#
# Linux: tried in core/join/sandbox.sh. Mac: UNVERIFIED, never run on one; the sandbox runs its logic with stand-ins.
# It keeps to Apple's bash 3.2.
set -euo pipefail

mac() { [ "$(uname -s)" = Darwin ]; }
# Programs come from the system's own folders. On a Mac, Homebrew's belong to a person, so nothing of theirs runs as root.
WAS="$PATH"; PATH=/usr/bin:/bin:/usr/sbin:/sbin
mac || PATH="$PATH:/usr/local/sbin:/usr/local/bin"
export PATH
umask 022

# a folder of its own: /etc/ringmaster can also hold this computer's approval keys (core/press-sign.mjs)
DIR=/etc/ringmaster/computer PORT=2222
BIN=/usr/local/bin/ringmaster-computer
UNITS=/etc/systemd/system
LABEL=dev.ringmaster.ssh
PLIST=/Library/LaunchDaemons/$LABEL.plist LOG=/var/log/ringmaster-ssh.log TOKEN=/var/run/ringmaster-pf.token
NEVER='You don’t need to open a port, change your router or turn on Tailscale Funnel. If anything asks you to, stop: it isn’t part of this.'

ok() { printf '✓ %s\n' "$*"; }
# stop <title> [words]: ends it, before anything has changed
stop() { printf '✗ %s\n' "$1" >&2; [ $# -lt 2 ] || printf '\n%s\n' "$2" >&2; exit 1; }
same() { if mac; then echo 'Nothing on this Mac has changed.'; else echo 'Nothing on this computer has changed.'; fi; }
agreed() { local a; printf 'Go on? [y/N] '; read -r a || a=; echo; case "$a" in y|Y|yes|Yes|YES) ;; *) return 1 ;; esac; }
# the undo's command: the short name where sudo finds it, else the whole path (setup writes which)
undo() { cat "$DIR/undo" 2>/dev/null || echo "$DIR/ringmaster-computer"; }
open_at() { (exec 3<>"/dev/tcp/$1/$PORT") 2>/dev/null; }

ADDRESS='^100\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$'
NAME='^[a-z0-9-]+(\.[a-z0-9-]+)+$'
KEY='^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43}$'

# --- the checks and the question, as the person who pasted the line -----------------------------------------------------

no_tailscale() {
  if mac; then stop 'Tailscale isn’t running on this Mac' "Install the Tailscale app from https://tailscale.com/download, open it and sign in.
Then paste the same line again. $(same)

After this Mac restarts, someone has to sign in before it can take jobs."; fi
  stop 'Tailscale isn’t running on this computer' "Ringmaster only reaches computers over Tailscale.

1. Install it: curl -fsSL https://tailscale.com/install.sh | sh
2. Sign in with $1’s account: sudo tailscale up
3. Paste the same line again

$NEVER

$(same)"
}

needs() { # <program> <where it comes from>
  command -v "$1" >/dev/null || stop "This computer has no $1" "$2
Then paste the same line again. $(same)"
}

join() {
  [[ $# = 2 && $1 =~ $NAME && $2 =~ $KEY ]] || stop 'This line isn’t complete' "Copy it again from Ringmaster. $(same)"
  local host="$1" key="$2" studio="${1%%.*}" ts="" t state own to v major minor
  # the app's own command on a Mac, or Homebrew's; only its answers go to the part that runs with the admin password
  for t in tailscale /Applications/Tailscale.app/Contents/MacOS/Tailscale /opt/homebrew/bin/tailscale /usr/local/bin/tailscale; do
    if command -v "$t" >/dev/null; then ts="$t"; break; fi
  done
  [ -n "$ts" ] || no_tailscale "$studio"
  state="$("$ts" status --json --peers=false 2>/dev/null)" || state=
  case "$state" in *'"BackendState": "Running"'*) ;; *) no_tailscale "$studio" ;; esac
  own="$("$ts" ip -4 2>/dev/null)" || own=
  [[ $own =~ $ADDRESS ]] || no_tailscale "$studio"
  if ! mac; then
    v="$("$ts" version)"; v="${v%%$'\n'*}"; major="${v%%.*}"; minor="${v#*.}"; minor="${minor%%.*}"
    [[ $major =~ ^[0-9]+$ && $minor =~ ^[0-9]+$ ]] && { [ "$major" -gt 1 ] || { [ "$major" = 1 ] && [ "$minor" -ge 96 ]; }; } ||
      stop "Ringmaster needs Tailscale 1.96 or newer. This computer has $major.$minor." "Update it: sudo tailscale update
Then paste the same line again. $(same)"
    [ -e /sys/class/net/tailscale0 ] || stop 'Tailscale has no network device of its own here (tailscale0)' "Ringmaster needs it to keep its SSH server on Tailscale only. Run tailscaled without --tun=userspace-networking.
Then paste the same line again. $(same)"
    [ -d /run/systemd/system ] || stop 'This computer doesn’t run systemd' "Ringmaster needs it to start its SSH server. $(same)"
    needs sshd 'It’s in the package openssh-server (openssh on Arch). On Debian and Ubuntu, installing it also turns on this
computer’s own SSH, which Ringmaster doesn’t use. To keep that off: sudo systemctl disable --now ssh.socket ssh.service'
    needs nft 'It’s in the package nftables.'
    needs ip 'It’s in the package iproute2.'
  fi
  [ "$(id -u)" = 0 ] || needs sudo 'Ringmaster asks for the admin password with it.'
  ok "This $(mac && echo Mac || echo computer) is on Tailscale"
  to="$("$ts" ip -4 "$host" 2>/dev/null)" || to=
  [ "$to" != "$own" ] || stop "This is $studio itself" "Paste the line on the computer you want to add. $(same)"
  [[ $to =~ $ADDRESS ]] && "$ts" ping --until-direct=false -c 3 "$to" >/dev/null 2>&1 ||
    stop "Can’t reach $studio over Tailscale." "Check that $studio is on, and that both computers use the same Tailscale account.
Then paste the same line again.

$NEVER

$(same)"
  ok "Reached $studio ($host)"
  if [ -f "$DIR/studio_key" ]; then
    [ "$(cat "$DIR/studio_key")" = "$(studio_line "$to" "$key")" ] || stop 'This computer already runs jobs for another Ringmaster' "If that one is gone, or its key has changed, run: sudo $(undo) remove
Then paste the same line again. $(same)"
  else
    for t in $(addresses); do
      ! open_at "$t" || stop "Something else on this computer already uses port $PORT" "Ringmaster’s SSH server needs it. $(same)"
    done
  fi
  cat <<TXT

To run jobs for $studio, this will:
  add an SSH server for Ringmaster that answers only on Tailscale
  add firewall rules that stop anything else reaching it

Your own logins and SSH settings stay as they are.
$NEVER
TXT
  # Tailscale's own SSH is another way in, which never looks at studio's key: said, and left to the person
  case "$("$ts" debug prefs 2>/dev/null || true)" in *'"RunSSH": true'*) printf '\nTailscale SSH is also on here. Ringmaster doesn’t use it. To turn it off: sudo tailscale set --ssh=false\n' ;; esac
  if mac; then
    printf '\nAfter this Mac restarts, someone has to sign in before it can take jobs.\n'
    case "$(/usr/libexec/ApplicationFirewall/socketfilterfw --getblockall 2>/dev/null || true)" in
      *ENABLED*|*'set to block all'*) printf '\nThis Mac’s firewall blocks all incoming connections, so %s may not get in. Ringmaster won’t change that.\n' "$studio" ;;
    esac
  fi
  echo
  agreed || { same; exit 1; }
  as_root /bin/bash "$0" setup "$host" "$key" "$to" "$own"
  cat <<TXT

This computer is ready to ask $studio to join. That step isn’t in this version of Ringmaster yet, so nobody can log in, $studio included.
To undo all of this, run: sudo $(undo) remove
TXT
}

as_root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo -p 'Password for this computer: ' "$@"; fi; }
root_only() { [ "$(id -u)" = 0 ] || stop 'This needs the admin password' "Run: sudo $(undo) $1"; }
studio_line() { printf 'restrict,from="%s" %s\n' "$1" "$2"; }

# --- the files ------------------------------------------------------------------------------------------------------------

sshd_config() { cat <<TXT
Port $PORT
HostKey $DIR/host_key
PidFile none
UsePAM no
PubkeyAuthentication yes
PasswordAuthentication no
KbdInteractiveAuthentication no
AuthenticationMethods publickey
PermitRootLogin no
AllowUsers rm-*
DisableForwarding yes
AuthorizedKeysFile $DIR/keys/%u
TXT
}

# Linux answers for all its addresses on every network, so listening on Tailscale's alone lets a neighbour in
firewall_nft() { cat <<TXT
table inet ringmaster
delete table inet ringmaster
table inet ringmaster {
  chain in {
    type filter hook input priority -10; policy accept;
    tcp dport $PORT iifname != { "tailscale0", "lo" } drop
  }
}
TXT
}

# Runs before the SSH server starts, and every minute: another firewall that starts or reloads can clear every table, this
# one too. Loading it again replaces it in one step, with no moment in between.
firewall_unit() { cat <<TXT
[Unit]
Description=Firewall rules for Ringmaster
After=nftables.service firewalld.service ufw.service
Before=ringmaster-ssh.service

[Service]
Type=oneshot
ExecStart=$(command -v nft) -f $DIR/firewall.nft
LogLevelMax=notice
TXT
}

firewall_timer() { cat <<TXT
[Unit]
Description=Puts back the firewall rules for Ringmaster

[Timer]
OnBootSec=30
OnUnitInactiveSec=30
AccuracySec=30

[Install]
WantedBy=timers.target
TXT
}

# With no address, ListenAddress is empty and sshd won't start; systemd tries again every 10 seconds
ssh_unit() { cat <<TXT
[Unit]
Description=SSH for Ringmaster, on Tailscale only
After=tailscaled.service ringmaster-firewall.service
Requires=ringmaster-firewall.service

[Service]
ExecStartPre=$(command -v tailscale) wait
ExecStart=/bin/sh -c 'exec $(command -v sshd) -D -f $DIR/sshd_config -o ListenAddress=\$\$($(command -v tailscale) ip -4)'
RuntimeDirectory=sshd
RuntimeDirectoryPreserve=yes
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
TXT
}

plist() { cat <<TXT
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array>
    <string>/bin/bash</string><string>$DIR/ringmaster-computer</string><string>start</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
TXT
}

# <Tailscale's interface>. By interface, never by address: a neighbour can give itself any address it likes. The Mac
# reaches its own addresses over lo0. Each project login (a file in keys/) gets two rules, so a server one of its jobs
# leaves open answers on the Mac itself and nowhere else. The first is for what its jobs ask for themselves: it keeps
# state, which lets the replies past the second. It isn't `quick`, so a later rule can still stop a job (T988).
firewall_pf() {
  local f
  echo "pass in quick on lo0 proto tcp from any to any port $PORT"
  echo "block drop in quick on ! $1 proto tcp from any to any port $PORT"
  for f in "$DIR"/keys/rm-*; do
    [ -f "$f" ] || continue
    echo "pass out proto { tcp, udp } from any to any user ${f##*/} keep state"
    echo "block drop in quick on ! lo0 proto { tcp, udp } from any to any user ${f##*/}"
  done
}

# --- setting it up, with the admin password -------------------------------------------------------------------------------

addresses() { if mac; then ifconfig; else ip addr; fi | awk '$1 == "inet" { sub(/\/.*/, "", $2); print $2 }'; }

# Ringmaster's own server answers at <address>: known by its key, so nothing else can pass for it
ours_at() {
  local key; key="$(cut -d' ' -f2 "$DIR/host_key.pub" 2>/dev/null)" && [ -n "$key" ] || return 1
  case "$(ssh-keyscan -T 2 -t ed25519 -p "$PORT" "$1" 2>/dev/null || true)" in *"$key"*) ;; *) return 1 ;; esac
}
answers() { local i; for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do ! ours_at "$1" || return 0; sleep 1; done; return 1; }

# The undo gets a short name only where nobody but root could swap it: Homebrew on a Mac can own /usr/local/bin. A folder
# that's there keeps its settings.
short_name() {
  local bin="${BIN%/*}"
  if [ ! -d "$bin" ]; then mkdir -p "$bin"; : > "$DIR/made-bin"; fi
  echo "$DIR/ringmaster-computer" > "$DIR/undo"
  [ "$(find -L "$bin" "${bin%/*}" -maxdepth 0 -user 0 ! -perm -020 ! -perm -002 | wc -l)" -eq 2 ] || return 0
  ln -sfn "$DIR/ringmaster-computer" "$BIN"
  # WAS is sudo's PATH here, and some systems' doesn't look there
  case ":$WAS:" in *":$bin:"*) echo ringmaster-computer > "$DIR/undo" ;; esac
}

unfinished() {
  printf '\n✗ That didn’t finish. To undo what it did, run: sudo %s remove\n' "$DIR/ringmaster-computer" >&2
  if mac; then echo "What went wrong may be in $LOG" >&2; else echo 'What went wrong may be in: journalctl -u ringmaster-ssh -u ringmaster-firewall' >&2; fi
}

setup() {
  root_only remove
  [[ $# = 4 && $1 =~ $NAME && $2 =~ $KEY && $3 =~ $ADDRESS && $4 =~ $ADDRESS ]] || stop 'This line isn’t complete' "$(same)"
  local key="$2" to="$3" own="$4" a i
  mkdir -p "$DIR/keys"
  install -m 755 "$0" "$DIR/ringmaster-computer.new"; mv -f "$DIR/ringmaster-computer.new" "$DIR/ringmaster-computer"
  trap unfinished EXIT
  short_name
  # kept when the line is pasted again: studio saves this key when it approves the computer
  [ -f "$DIR/host_key" ] || ssh-keygen -q -t ed25519 -N '' -C ringmaster -f "$DIR/host_key"
  studio_line "$to" "$key" > "$DIR/studio_key"
  echo "$own" > "$DIR/address"
  sshd_config > "$DIR/sshd_config"
  if mac; then
    plist > "$PLIST"
    launchctl bootout "system/$LABEL" 2>/dev/null || true
    # the old one takes a moment to go
    for i in 1 2 3 4 5 6 7 8 9 10; do
      if launchctl bootstrap system "$PLIST" 2>/dev/null; then break; fi
      [ "$i" != 10 ] || { echo '✗ launchd didn’t take Ringmaster’s SSH server' >&2; exit 1; }
      sleep 1
    done
  else
    firewall_nft > "$DIR/firewall.nft"
    firewall_unit > "$UNITS/ringmaster-firewall.service"
    firewall_timer > "$UNITS/ringmaster-firewall.timer"
    ssh_unit > "$UNITS/ringmaster-ssh.service"
    systemctl daemon-reload
    systemctl enable --quiet ringmaster-firewall.timer ringmaster-ssh
    systemctl restart ringmaster-firewall.service ringmaster-firewall.timer ringmaster-ssh
  fi
  answers "$own" || { echo "✗ Ringmaster’s SSH server doesn’t answer on $own" >&2; exit 1; }
  for a in $(addresses); do
    [ "$a" = "$own" ] || ! open_at "$a" || { echo "✗ Port $PORT also answers on $a" >&2; exit 1; }
  done
  trap - EXIT
  ok "SSH answers on $own, port $PORT, and nowhere else"
}

# --- what launchd runs on a Mac -------------------------------------------------------------------------------------------

# Tailscale's interface: a tunnel that holds this Mac's Tailscale address. Its number changes, so it's looked up each time.
tunnel() { ifconfig | awk -v a="$1" '/^[a-z]/ { i = $1; sub(/:$/, "", i) } $1 == "inet" && $2 == a && i ~ /^utun[0-9]+$/ { print i; exit }'; }
pf_on() { case "$(pfctl -s info 2>/dev/null || true)" in *'Status: Enabled'*) ;; *) return 1 ;; esac; }
# rules under com.apple/ run beside Apple's own and replace none, but only while the Mac's main rules still call them: a VPN
# can load others. The scrub-anchor of the same name doesn't count.
pf_calls() { case $'\n'"$(pfctl -s rules 2>/dev/null || true)" in *$'\n''anchor "com.apple/*"'*) ;; *) return 1 ;; esac; }
pf_holds() { pf_on && pf_calls && [ -n "$(pfctl -a com.apple/ringmaster -s rules 2>/dev/null || true)" ]; }

start() {
  root_only remove
  local own on pid
  own="$(cat "$DIR/address")"
  on="$(tunnel "$own")"
  [ -n "$on" ] || { echo "Tailscale’s address $own isn’t here yet" >&2; exit 1; }
  pf_calls || { echo 'The Mac’s firewall no longer runs the com.apple rules, so Ringmaster’s wouldn’t count' >&2; exit 1; }
  firewall_pf "$on" > "$DIR/firewall.pf"
  pfctl -a com.apple/ringmaster -f "$DIR/firewall.pf" 2>/dev/null || { echo 'The firewall rules didn’t load' >&2; exit 1; }
  # -E counts who needs the firewall on; the token gives Ringmaster's count back when it's removed
  if ! pf_on || [ ! -s "$TOKEN" ]; then pfctl -E 2>&1 | sed -n 's/^Token : //p' > "$TOKEN"; fi
  pf_holds || { echo 'The firewall rules aren’t on' >&2; exit 1; }
  "$(command -v sshd)" -D -f "$DIR/sshd_config" -o "ListenAddress=$own" & pid=$!
  trap 'kill "$pid" 2>/dev/null; exit 0' TERM INT
  # it lives as long as its server: a new tunnel number or lost rules end both, and launchd starts it again with the right ones
  while kill -0 "$pid" 2>/dev/null && [ "$(tunnel "$own")" = "$on" ] && pf_holds; do sleep 5; done
  kill "$pid" 2>/dev/null || true
  exit 1
}

# --- the undo -------------------------------------------------------------------------------------------------------------

remove() {
  root_only remove
  [ -d "$DIR" ] || stop 'There’s nothing of Ringmaster’s to remove here'
  local own i
  echo 'This removes Ringmaster’s SSH server, its firewall rules and all its files.'
  agreed || { echo 'Nothing was removed.'; exit 1; }
  own="$(cat "$DIR/address" 2>/dev/null || true)"
  if mac; then
    launchctl bootout "system/$LABEL" 2>/dev/null || true
    pfctl -a com.apple/ringmaster -F all 2>/dev/null || true
    [ ! -s "$TOKEN" ] || pfctl -X "$(cat "$TOKEN")" 2>/dev/null || true
    [ -z "$(pfctl -a com.apple/ringmaster -s rules 2>/dev/null || true)" ] || stop 'The firewall rules are still there'
  else
    systemctl disable --quiet --now ringmaster-ssh ringmaster-firewall.timer 2>/dev/null || true
    systemctl stop ringmaster-firewall.service 2>/dev/null || true
    nft delete table inet ringmaster 2>/dev/null || true
    ! nft list table inet ringmaster >/dev/null 2>&1 || stop 'The firewall rule is still there'
  fi
  for i in 1 2 3 4 5 6 7 8 9 10; do
    [ -n "$own" ] && ours_at "$own" || break
    [ "$i" != 10 ] || stop "Ringmaster’s SSH server still answers on port $PORT" 'Restart this computer, then run this again.'
    sleep 1
  done
  if [ -n "$own" ] && open_at "$own"; then ok "Ringmaster’s SSH server is off. Something else on this computer uses port $PORT"; else ok "Nothing answers on port $PORT"; fi
  # the command goes last, so it's still there to run again if something above stopped it
  if mac; then rm -f "$PLIST" "$LOG" "$TOKEN"
  else
    rm -f "$UNITS/ringmaster-ssh.service" "$UNITS/ringmaster-firewall.service" "$UNITS/ringmaster-firewall.timer"
    systemctl daemon-reload; systemctl reset-failed ringmaster-ssh ringmaster-firewall.service ringmaster-firewall.timer 2>/dev/null || true
  fi
  [ "$(readlink "$BIN" 2>/dev/null || true)" != "$DIR/ringmaster-computer" ] || rm -f "$BIN"
  [ ! -e "$DIR/made-bin" ] || rmdir "${BIN%/*}" 2>/dev/null || true
  rm -rf "$DIR"; rmdir "${DIR%/*}" 2>/dev/null || true
  ok 'Ringmaster’s firewall rules and files are gone, with studio’s key'
  printf '\nTailscale is still on, and your own logins are as they were.\n'
}

main() {
  case "${1:-}" in
    setup|start|remove) "$@" ;;
    ''|-h|--help) sed -n '2,/^set -euo/p' "$0" | sed '$d; s/^# \{0,1\}//' ;;
    *) join "$@" ;;
  esac
}
# with its exit on the same line, bash has read it all before `remove` deletes this file
main "$@"; exit
