#!/bin/bash
# Ringmaster on a computer that runs jobs for another one (T986): what the line from `ringmaster join-line` downloads,
# checks and runs there. This one file is all the check covers, so every file it writes is in here and it downloads
# nothing: a missing program is named, never installed.
#
#   join.sh <studio's Tailscale name> <studio's SSH key>   check, ask, then set up Ringmaster's own SSH server
#   sudo ringmaster-computer repair                        put its SSH server and firewall rules back as they were
#   sudo ringmaster-computer remove                        undo all of it (this script, kept on the computer)
#
# Inside: `setup` and `logins` (the parts that need the admin password), `firewall` (what systemd runs), `check` (what
# studio runs before each job, as the project's login) and `start` (what launchd runs on a Mac).
#
# The server is the system's own sshd, a second copy on port 2222 that listens on the Tailscale address alone. It takes a
# key only, from studio's address only, and only for logins named rm-*. A login needs a file in $DIR/keys: until a project
# is approved there is none, and nobody can log in, studio included.
#
# Then it asks studio to join (T987): one HTTPS request to studio's board with this server's public key, nothing else.
# The reply brings a code to type on the board, and waits for the answer.
#
# Approved (T988), it makes one login for each project, and nothing else on this computer is shared with it:
#   - no password, no group but its own, and no program can give it more rights (NoNewPrivileges)
#   - people's home folders, /tmp and /run are not there for it (the server's own view of the disk). /run holds the
#     sockets of Tailscale, Docker and D-Bus, each a way past the firewall rules or into more rights
#   - its network is this computer itself and the public internet: firewall_nft
# Pasting the line again closes every login until studio's owner approves again, and only the newest approval's logins
# exist after that. So an older approval, put back on studio by a program there, opens nothing: `approval` says which one
# this computer holds, in a file only root can write.
# A Mac gets no logins yet: iOS builds on an added Mac are T990's.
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
HOMES=/var/lib/ringmaster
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
LOGIN='^rm-[a-z0-9][a-z0-9-]{0,27}$'
APPROVAL='^[A-Za-z0-9_-]{16,64}$'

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
    needs useradd 'It’s in the package passwd (shadow-utils on Fedora, shadow on Arch).'
    needs setpriv 'It’s in the package util-linux.'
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
  takes_requests "$host" "$to"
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
TXT
  mac || cat <<TXT
  make a login for each project you approve, with no admin rights
  stop those logins reaching your other devices and your home folder
TXT
  cat <<TXT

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
  if mac; then ask_to_join "$host" "$to" 3>/dev/null; return; fi
  # the part that makes the logins starts now, while the admin password still counts, and waits for the answer on a pipe
  { ask_to_join "$host" "$to" 3>&1 1>&4 | as_root /bin/bash "$DIR/ringmaster-computer" logins "$studio"; } 4>&1
}

# curl to studio's board: over HTTPS only, past any proxy and the person's own curl settings, following nothing
# <host> <its address>: known from Tailscale, since a computer that doesn't take Tailscale's DNS can't look the name up. The
# certificate is still checked against the name
board() { local host="$1" to="$2"; shift 2; curl -q -s --noproxy '*' --proto =https --resolve "$host:443:$to" "$@"; }

# Whether studio takes a request from this line, asked while nothing here has changed. JOINS is core/join/ask.mjs's.
JOINS=2
takes_requests() {
  local studio="${1%%.*}" head takes
  head="$(board "$1" "$2" -I --max-time 30 "https://$1/join")" || stop "$studio’s board doesn’t answer" "Check that Ringmaster is running on $studio.
Then paste the same line again. $(same)"
  takes="$(printf '%s\n' "$head" | tr -d '\r' | awk 'tolower($1) == "x-ringmaster-join:" { print $2; exit }')"
  [ "$takes" != "$JOINS" ] || return 0
  [ "$takes" != closed ] || stop "$studio can’t add a computer right now" "On your board, open Settings, then Computers, and press Add a computer: it says what to fix.
Then paste the same line again. $(same)"
  [ -z "$takes" ] || stop 'This line is from an older Ringmaster.' "Open your board, press Add a computer and copy the new one. $(same)"
  stop "$studio didn’t say it takes new computers" "Wait a minute and paste the same line again. If it says this again, update Ringmaster on $studio and copy a new line. $(same)"
}

not_added() { # <title> [what to do]
  printf '\n✗ %s\n' "$1" >&2; [ $# -lt 2 ] || printf '\n%s\n' "$2" >&2
  printf '\nNobody can log in to this computer through Ringmaster yet, %s included.\nTo undo what the line set up, run: sudo %s remove\n' "$studio" "$(undo)" >&2
  exit 1
}

# The logins to make go to fd 3, and only once the whole answer is here
ask_to_join() {
  local studio="${1%%.*}" key line code='' answer='' logins='' approval='' again='Paste the same line again for a new code.'
  key="$(cut -d' ' -f1,2 "$DIR/host_key.pub")"
  trap 'not_added "Stopped."' INT
  # studio's words are printed on this terminal, so nothing in them may steer it
  while IFS= read -r line; do
    line="${line//[[:cntrl:]]/}"
    case "$line" in
      'code '*)
        code="${line#code }"; [[ $code =~ ^[0-9A-Z]{3}-[0-9A-Z]{3}$ ]] || { answer='no request'; break; }
        ok "Asked $studio to join"
        printf '\nYour code is %s\nType it on your board to approve this computer. It works for 10 minutes.\n\nWaiting…\n' "$code" ;;
      'login '*) logins="$logins$line"$'\n' ;;
      'approval '*) approval="$line" ;;
      'approved '*|'no '*) answer="$line"; break ;;
    esac
  done < <(board "$1" "$2" -N --max-time 660 -H 'content-type: application/json' --data-binary "{\"v\":1,\"key\":\"$key\"}" "https://$1/api/join" || true)
  trap - INT
  case "$answer" in
    'approved '*) [ -n "$code" ] || not_added "$studio’s answer didn’t make sense" "$again" ;;
    'no refused') not_added "$studio refused this computer" 'It can ask again in a day.' ;;
    'no unsaved') not_added "$studio refused this computer" ;;
    'no day') not_added "$studio refused this computer less than a day ago" 'It can’t ask again until a day has passed.' ;;
    'no tries') not_added 'The wrong code was typed five times' "$again" ;;
    'no timeout') not_added 'The code ran out' "$again" ;;
    'no again') not_added 'This computer asked again, so this request ended' 'Use the newer code.' ;;
    'no full') not_added 'Three other computers are already waiting' "Approve or refuse one on your board. $again" ;;
    'no often') not_added 'Too many tries' "Wait a minute. $again" ;;
    'no ready') not_added "$studio can’t add a computer right now" "On your board, open Settings, then Computers, and press Add a computer: it says what to fix. $again" ;;
    'no board') not_added "$studio’s board restarted" "$again" ;;
    'no '*) not_added "$studio didn’t take the request" "Copy a new line from your board and paste that." ;;
    *) not_added "The connection to $studio ended" "$again" ;;
  esac
  ok "Approved on $studio, for ${answer#approved }"
  printf '%s%s\ngo\n' "$logins" "$approval" >&3
  ! mac || cat <<TXT

iOS builds on this Mac come with a later version of Ringmaster. Until then nobody can log in to it, $studio included.
To undo all of this, run: sudo $(undo) remove
TXT
}

as_root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo -p 'Password for this computer: ' "$@"; fi; }
root_only() { [ "$(id -u)" = 0 ] || stop 'This needs the admin password' "Run: sudo $(undo) $1"; }
studio_line() { printf 'restrict,from="%s" %s\n' "$1" "$2"; }

# --- the files ------------------------------------------------------------------------------------------------------------

sshd_config() { # <studio's address>
  cat <<TXT
Port $PORT
HostKey $DIR/host_key
PidFile none
UsePAM no
PubkeyAuthentication yes
PasswordAuthentication no
KbdInteractiveAuthentication no
AuthenticationMethods publickey
PermitRootLogin no
AllowUsers rm-*@$1
DisableForwarding yes
PermitTTY no
PermitUserRC no
PermitTunnel no
ClientAliveInterval 15
ClientAliveCountMax 4
AuthorizedKeysFile $DIR/keys/%u
TXT
}

# Linux answers for all its addresses on every network, so listening on Tailscale's alone lets a neighbour in: `in`.
#
# `job` is what a project's login may reach: this computer itself (127.0.0.1, where its own test servers are), the name
# server, and the public internet. Not the local network, nothing on Tailscale (studio's board included), no IPv6, no
# multicast or broadcast. An answer from a server one of its jobs leaves open goes nowhere but this computer. A refusal is
# "No route to host", which no port that is only closed says: that is how `check` knows the rules are there.
firewall_nft() {
  local f ids='' dns; for f in $(made); do ids="$ids${ids:+, }$(id -u "$f")"; done
  dns="$(awk '$1 == "nameserver" && $2 ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/ && $2 !~ /^127\./ { printf "%s%s", n++ ? ", " : "", $2 }' /etc/resolv.conf 2>/dev/null || true)"
  # nft takes no empty list
  [ -z "$ids" ] || ids="meta skuid { $ids } jump job"
  [ -z "$dns" ] || dns="ip daddr { $dns } meta l4proto { tcp, udp } th dport 53 accept"
  cat <<TXT
table inet ringmaster
delete table inet ringmaster
table inet ringmaster {
  chain in {
    type filter hook input priority -10; policy accept;
    tcp dport $PORT iifname != { "tailscale0", "lo" } drop
  }
  chain job {
    ct direction reply oifname != "lo" drop
    ip daddr 127.0.0.0/8 accept
    ip6 daddr ::1 accept
    $dns
    fib daddr type { local, broadcast, multicast } reject with icmpx admin-prohibited
    ip daddr { 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16, 224.0.0.0/3 } reject with icmpx admin-prohibited
    meta nfproto ipv6 reject with icmpx admin-prohibited
  }
  chain out {
    type filter hook output priority 0; policy accept;
    $ids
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
StartLimitIntervalSec=0

[Service]
Type=oneshot
ExecStart=/bin/bash $DIR/ringmaster-computer firewall
LogLevelMax=notice
TXT
}

firewall_timer() { cat <<TXT
[Unit]
Description=Puts back the firewall rules for Ringmaster
StartLimitIntervalSec=0

[Timer]
OnBootSec=30
OnUnitInactiveSec=30
AccuracySec=30

[Install]
WantedBy=timers.target
TXT
}

# With no address, ListenAddress is empty and sshd won't start; systemd tries again every 10 seconds. The + lines run
# outside the server's own view of the disk, where Tailscale's socket is.
# That view holds for every job, and for whatever a job leaves running: no home folders, a /tmp of its own, and a /run with
# nothing in it but how names are looked up. It stays so when Tailscale restarts and makes its socket again.
ssh_unit() {
  local h; cat <<TXT
[Unit]
Description=SSH for Ringmaster, on Tailscale only
After=tailscaled.service ringmaster-firewall.service
Requires=ringmaster-firewall.service
StartLimitIntervalSec=0

[Service]
ExecStartPre=+$(command -v tailscale) wait
ExecStartPre=+/bin/sh -c '$(command -v tailscale) ip -4 > $DIR/listen || :'
ExecStart=/bin/sh -c 'exec $(command -v sshd) -D -f $DIR/sshd_config -o ListenAddress=\$\$(cat $DIR/listen)'
RuntimeDirectory=sshd
RuntimeDirectoryPreserve=yes
Restart=always
RestartSec=10
NoNewPrivileges=yes
ProtectHome=yes
PrivateTmp=yes
ProtectProc=invisible
TemporaryFileSystem=/run:mode=755
BindReadOnlyPaths=/run/sshd -/run/systemd/resolve -/run/NetworkManager -/run/resolvconf
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
TXT
  # someone's home folder can be anywhere
  people | while IFS= read -r h; do
    case "$h" in /home/*|/root|/root/*) ;; *) [[ ! $h =~ ^/[A-Za-z0-9._/-]+$ ]] || echo "InaccessiblePaths=-$h" ;; esac
  done
  cat <<TXT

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

# --- the projects' logins (Linux) ----------------------------------------------------------------------------------------

# the logins this script made, one a line
made() { local f; for f in "$DIR"/logins/rm-*; do [ ! -f "$f" ] || ! id "${f##*/}" >/dev/null 2>&1 || echo "${f##*/}"; done; }

# the home folder of everyone who can log in here, one a line
people() {
  getent passwd | awk -F: '$1 !~ /^rm-/ && ($3 == 0 || $3 >= 1000) && $7 !~ /(nologin|false|sync)$/ && $6 ~ /^\/./ && $6 != "/nonexistent" && $6 != "/var/empty" { print $6 }' | sort -u
}

# its home belongs to root, so no job can leave a .bashrc there that the next one, or studio's check, would run. What a
# job writes goes in the two folders inside
make_login() {
  local home="$HOMES/$1"
  if [ ! -f "$DIR/logins/$1" ]; then
    ! getent passwd "$1" >/dev/null || no_logins "This computer already has a login called $1, and Ringmaster didn’t make it"
    mkdir -p "$DIR/logins"; : > "$DIR/logins/$1"
  fi
  # '*' is a password nobody has; without it the login counts as locked, and SSH refuses it
  id "$1" >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir "$home" --shell /bin/bash --password '*' "$1"
  install -d -m 711 "$HOMES"
  install -d -m 750 -g "$1" "$home"
  install -d -m 700 -o "$1" -g "$1" "$home/home" "$home/tmp"
}

drop_login() {
  local i uid
  rm -f "$DIR/keys/$1"
  if uid="$(id -u "$1" 2>/dev/null)" && [ "$uid" != 0 ]; then
    for i in 1 2 3 4 5; do pkill -KILL -U "$uid" 2>/dev/null || break; sleep 1; done
    userdel "$1" 2>/dev/null || ! id "$1" >/dev/null 2>&1 || return 1
    ! getent group "$1" >/dev/null || groupdel "$1" 2>/dev/null || true
  fi
  rm -rf --one-file-system "${HOMES:?}/$1"
  rm -f "$DIR/logins/$1"
}

# as_login <login> <command…>: as studio's jobs run, with the SSH server's own view of the disk
as_login() {
  local l="$1" pid; shift
  pid="$(systemctl show -p MainPID --value ringmaster-ssh)"; [ "${pid:-0}" -gt 0 ] || return 1
  nsenter -t "$pid" -m -- setpriv --reuid "$(id -u "$l")" --regid "$(id -g "$l")" --clear-groups --no-new-privs -- "$@"
}

no_logins() { # <title> [what to do]
  rm -f "$DIR"/keys/rm-* "$DIR/approval"
  printf '\n✗ %s\n' "$1" >&2; [ $# -lt 2 ] || printf '\n%s\n' "$2" >&2
  printf '\nThis computer wasn’t added, so nobody can log in to it, %s included.\nTo undo what the line set up, run: sudo %s remove\n' "$studio" "$(undo)" >&2
  trap - EXIT; exit 1
}

# What `check` found, in words; core/join/jobs.mjs has studio's own
found() {
  case "$1" in
    'no rights') echo "$2 has more rights than its own" ;;
    'no home') echo "$2 can open someone’s home folder" ;;
    'no tailscale') echo "$2 can use this computer’s Tailscale" ;;
    'no firewall') echo "$2 can reach your other devices" ;;
    *) echo "$2 couldn’t be checked" ;;
  esac
}

# logins <studio's name>: the approval and its logins arrive on stdin, `go` last. Without it there was no approval
logins() {
  root_only remove
  studio="$1"
  local line go='' approval='' want='' l said seen='' i
  while IFS= read -r line; do
    case "$line" in
      'login '*) l="${line#login }"; [[ $l =~ $LOGIN ]] || no_logins "$studio’s answer didn’t make sense" 'Paste the same line again for a new code.'; want="$want $l" ;;
      'approval '*) approval="${line#approval }" ;;
      go) go=1; break ;;
    esac
  done
  [ -n "$go" ] || exit 1
  [[ $approval =~ $APPROVAL && -n $want ]] || no_logins "$studio’s answer didn’t make sense" "Update Ringmaster on $studio, then paste the same line again."
  trap 'no_logins "That didn’t finish" "What went wrong may be above, or in: journalctl -u ringmaster-ssh -u ringmaster-firewall"' EXIT
  # a project that was dropped takes its login and its files along
  for l in $(made); do case " $want " in *" $l "*) ;; *) drop_login "$l"; ok "Removed the login $l, for a project you didn’t pick" ;; esac; done
  for l in $want; do make_login "$l"; done
  # the rules first, then the key: a login never opens without them. Loaded here: restarting their service would restart
  # the SSH server that needs it, and end every job
  firewall
  for l in $want; do
    said="$(as_login "$l" /bin/bash "$DIR/ringmaster-computer" check 2>/dev/null | tail -n 1)" || said=
    [ "$said" = ok ] || no_logins "$(found "$said" "$l")"
    ok "Made the login $l. It has no admin rights, and can’t open your home folder or reach your other devices"
    rm -f "$HOMES/$l/home/.studio"
  done
  for l in $want; do cp "$DIR/studio_key" "$DIR/keys/$l.new"; mv -f "$DIR/keys/$l.new" "$DIR/keys/$l"; done
  echo "$approval" > "$DIR/approval"
  trap - EXIT
  # studio tries each login now, and leaves a file there
  echo "Waiting for $studio to get in…"
  for i in $(seq 90); do
    for l in $want; do [ ! -e "$HOMES/$l/home/.studio" ] || seen=1; done
    [ -z "$seen" ] || break
    sleep 1
  done
  [ -n "$seen" ] || stop "$studio can’t get in to this computer, though both are on Tailscale. Another firewall here may be blocking it." "Ringmaster hasn’t changed that firewall, and it won’t. This computer takes no jobs until $studio gets in.
Ask whoever set the firewall up to let Tailscale reach port $PORT, then press Check again on your board.
Or undo all of this: sudo $(undo) remove"
  ok "$studio got in with its key"
  printf '\nThis computer now runs jobs for %s.\nTo undo all of this, run: sudo %s remove\n' "$studio" "$(undo)"
}

# check [studio]: as a project's login, before each job. It says which approval this computer holds, then `ok` or what is
# wrong. It is there for what goes wrong by itself (another firewall cleared the rules, a folder was opened up): a job that
# wanted to could lie here, about rules that already hold it.
check() {
  local to h said
  [ "$(id -u)" != 0 ] || { echo 'no rights'; exit 1; }
  echo "approval $(cat "$DIR/approval" 2>/dev/null || true)"
  [ "${1:-}" != studio ] || : > "$HOMES/$(id -un)/home/.studio"
  [ "$(id -G)" = "$(id -g)" ] && [ "$(id -gn)" = "$(id -un)" ] || { echo 'no rights'; exit 1; }
  while IFS= read -r h; do
    [ ! -r "$h" ] && [ ! -x "$h" ] || { echo 'no home'; exit 1; }
  done < <(people)
  ! timeout 5 tailscale status >/dev/null 2>&1 || { echo 'no tailscale'; exit 1; }
  to="$(cat "$DIR/studio")"
  said="$(LC_ALL=C timeout 5 bash -c 'exec 3<>"/dev/tcp/$1/443"' - "$to" 2>&1 || true)"
  case "$said" in *'No route to host'*) echo ok ;; *) echo 'no firewall'; exit 1 ;; esac
}

firewall() {
  root_only repair
  firewall_nft > "$DIR/firewall.nft.new"; mv -f "$DIR/firewall.nft.new" "$DIR/firewall.nft"
  nft -f "$DIR/firewall.nft"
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
  local key="$2" to="$3" own="$4" a
  mkdir -p "$DIR/keys"
  # closed until it is approved again: from here on no older approval opens anything
  rm -f "$DIR"/keys/rm-* "$DIR/approval"
  install -m 755 "$0" "$DIR/ringmaster-computer.new"; mv -f "$DIR/ringmaster-computer.new" "$DIR/ringmaster-computer"
  trap unfinished EXIT
  short_name
  # kept when the line is pasted again: studio saves this key when it approves the computer
  [ -f "$DIR/host_key" ] || ssh-keygen -q -t ed25519 -N '' -C ringmaster -f "$DIR/host_key"
  studio_line "$to" "$key" > "$DIR/studio_key"
  echo "$own" > "$DIR/address"
  echo "$to" > "$DIR/studio"
  serve
  answers "$own" || { echo "✗ Ringmaster’s SSH server doesn’t answer on $own" >&2; exit 1; }
  for a in $(addresses); do
    [ "$a" = "$own" ] || ! open_at "$a" || { echo "✗ Port $PORT also answers on $a" >&2; exit 1; }
  done
  trap - EXIT
  ok "SSH answers on $own, port $PORT, and nowhere else"
}

# the server and its rules, written and started again from what setup saved
serve() {
  local i
  sshd_config "$(cat "$DIR/studio")" > "$DIR/sshd_config"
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
    firewall_unit > "$UNITS/ringmaster-firewall.service"
    firewall_timer > "$UNITS/ringmaster-firewall.timer"
    ssh_unit > "$UNITS/ringmaster-ssh.service"
    systemctl daemon-reload
    systemctl enable --quiet ringmaster-firewall.timer ringmaster-ssh
    systemctl restart ringmaster-firewall.service ringmaster-firewall.timer ringmaster-ssh
  fi
}

repair() {
  root_only repair
  [ -f "$DIR/studio" ] || stop 'There’s nothing of Ringmaster’s to repair here'
  local own; own="$(cat "$DIR/address")"
  serve
  answers "$own" || stop "Ringmaster’s SSH server doesn’t answer on $own" "$(mac && echo "What went wrong may be in $LOG" || echo 'What went wrong may be in: journalctl -u ringmaster-ssh -u ringmaster-firewall')"
  ok 'Ringmaster’s SSH server and firewall rules are back. Nothing else was changed'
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

# stopped <address>: Ringmaster's server is known to be off. The system has to say so itself: no answer isn't a yes, and nor
# is a quiet port, which a busy server has too
stopped() {
  local said
  if mac; then ! launchctl print "system/$LABEL" >/dev/null 2>&1 || return 1
  else
    said=" $(systemctl show -p ActiveState -p MainPID ringmaster-ssh 2>/dev/null | tr '\n' ' ')"
    case "$said" in *' MainPID=0 '*) ;; *) return 1 ;; esac
    case "$said" in *' ActiveState=inactive '*|*' ActiveState=failed '*) ;; *) return 1 ;; esac
  fi
  [ -z "$1" ] || ! ours_at "$1"
}

remove() {
  root_only remove
  [ -d "$DIR" ] || stop 'There’s nothing of Ringmaster’s to remove here'
  local own i l
  echo 'This removes Ringmaster’s SSH server, its firewall rules, its projects’ logins and all its files.'
  agreed || { echo 'Nothing was removed.'; exit 1; }
  own="$(cat "$DIR/address" 2>/dev/null || true)"
  # nobody new gets in from here on, even if the server can't be stopped
  rm -f "$DIR"/keys/rm-* "$DIR/approval"
  if mac; then launchctl bootout "system/$LABEL" 2>/dev/null || true
  else
    systemctl disable --quiet ringmaster-ssh 2>/dev/null || true
    systemctl stop ringmaster-ssh 2>/dev/null || true
  fi
  # only the rules keep others away from the server and its jobs away from your devices: they stay until it's known to be off
  for i in 1 2 3 4 5 6 7 8 9 10; do
    ! stopped "$own" || break
    [ "$i" != 10 ] || stop 'Ringmaster’s SSH server didn’t stop, so its firewall rules are still on. Nobody new can log in to it' 'Restart this computer, then run this again.'
    sleep 1
  done
  if mac; then
    pfctl -a com.apple/ringmaster -F all 2>/dev/null || true
    [ ! -s "$TOKEN" ] || pfctl -X "$(cat "$TOKEN")" 2>/dev/null || true
    [ -z "$(pfctl -a com.apple/ringmaster -s rules 2>/dev/null || true)" ] || stop 'The firewall rules are still there'
  else
    systemctl disable --quiet --now ringmaster-firewall.timer 2>/dev/null || true
    systemctl stop ringmaster-firewall.service 2>/dev/null || true
    nft delete table inet ringmaster 2>/dev/null || true
    ! nft list table inet ringmaster >/dev/null 2>&1 || stop 'The firewall rule is still there'
  fi
  if [ -n "$own" ] && open_at "$own"; then ok "Ringmaster’s SSH server is off. Something else on this computer uses port $PORT"; else ok "Nothing answers on port $PORT"; fi
  if ! mac; then
    for l in $(made); do drop_login "$l" || stop "The login $l is still there" 'Restart this computer, then run this again.'; ok "The login $l and its files are gone"; done
    rmdir "$HOMES" 2>/dev/null || true
  fi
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
    setup|logins|firewall|check|repair|start|remove) "$@" ;;
    ''|-h|--help) sed -n '2,/^set -euo/p' "$0" | sed '$d; s/^# \{0,1\}//' ;;
    *) join "$@" ;;
  esac
}
# with its exit on the same line, bash has read it all before `remove` deletes this file
main "$@"; exit
