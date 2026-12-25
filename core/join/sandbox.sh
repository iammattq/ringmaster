#!/bin/bash
# Tries core/join/join.sh for real, in throwaway containers with no network (T986). Needs Docker and node; changes nothing
# on the machine it runs on, and removes its containers when it ends. Not part of the test suite: run it on the PC after a
# change to join.sh:   ringmaster heavy join-sandbox --kind suite --on pc bash core/join/sandbox.sh
#
#   linux: Ubuntu 24.04 with its real systemd, sudo, sshd and nft, a restart, and two other machines (network namespaces):
#          studio, and another device, over tailscale0; a neighbour on the local network over eth0.
#   mac:   bash 3.2, as on a Mac, with a real sshd. launchd, pf, ifconfig and uname are stand-ins, so this shows what the
#          script asks of them and how it reacts, never what a Mac does.
#   In both, tailscale and curl are stand-ins: curl hands over this checkout's script for the pinned address.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OWN=100.64.0.9 STUDIO=100.64.0.1 OTHER=100.64.0.7 HOST=studio.example-tail.ts.net
FAILS=0
want() { # <what> <text it must hold> <output>
  case "$3" in *"$2"*) echo "ok    $1" ;; *) echo "FAIL  $1: wanted \"$2\", got: ${3:0:900}"; FAILS=$((FAILS + 1)) ;; esac
}
t() { # <what> <command…>: it must succeed
  local what="$1" out; shift; if out="$("$@" 2>&1)"; then echo "ok    $what"; else echo "FAIL  $what: ${out:0:900}"; FAILS=$((FAILS + 1)); fi
}
not() { ! "$@"; }
soon() { local i; for i in $(seq 65); do "$@" >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }   # within a minute
finish() { echo "== $1: $FAILS failed"; [ "$FAILS" = 0 ]; exit; }

# --- in both containers -----------------------------------------------------------------------------------------------------
stand_ins() { # <where tailscale goes>
  mkdir -p /ts "$(dirname "$1")"
  cat > "$1" <<'S'
#!/bin/bash
case "$*" in
  'status --json --peers=false') [ ! -e /ts/off ] || exit 1; printf '{\n  "BackendState": "Running"\n}\n' ;;
  version) cat /ts/version; echo '  a later line' ;;
  'ip -4') [ -s /ts/address ] && cat /ts/address ;;
  'ip -4 studio.example-tail.ts.net') echo 100.64.0.1 ;;
  ping*) [ ! -e /ts/unreachable ] ;;
  wait) [ -e /ts/wait-lies ] || for i in 1 2 3; do [ -s /ts/address ] && exit 0; sleep 1; done; [ -e /ts/wait-lies ] ;;
  'debug prefs') echo '  "RunSSH": true,' ;;
  *) exit 64 ;;
esac
S
  cat > /usr/bin/curl <<'S'
#!/bin/bash
case "$*" in *'/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/core/join/join.sh -o '*) cat /work/join.sh > "${@: -1}" ;; *) exit 22 ;; esac
S
  # types an answer, then the admin password, at the prompts, in a terminal of its own
  cat > /work/type.py <<'S'
import os, pty, select, sys, time
answer, *cmd = sys.argv[1:]
pid, fd = pty.fork()
if pid == 0: os.execvp(cmd[0], cmd)
out, said, end = b'', set(), time.time() + 40
while time.time() < end:
    if not select.select([fd], [], [], 1)[0]: continue
    try: b = os.read(fd, 4096)
    except OSError: break
    if not b: break
    out += b
    for prompt, words in ((b'[y/N] ', answer.encode()), (b'Password for this computer: ', b'pat-password')):
        if prompt in out and prompt not in said: os.write(fd, words + b'\n'); said.add(prompt)
else: os.kill(pid, 9); out += b'\nSTUCK'
sys.stdout.buffer.write(out.replace(b'\r\n', b'\n')); sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]) & 255)
S
  chmod 755 "$1" /usr/bin/curl; chmod 644 /work/*
  echo 1.96.2 > /ts/version; echo $OWN > /ts/address; chmod 777 /ts
  mkdir -p /keys; chmod 700 /keys
  local k; for k in studio stranger; do [ -f /keys/$k ] || ssh-keygen -q -t ed25519 -N '' -C '' -f /keys/$k; done
}
line() { sed "s|KEY|$(cut -d' ' -f1,2 "/keys/${1:-studio}.pub")|" /work/line; }
paste() { su pat -c "cd; python3 /work/type.py $1 bash -c \"\$(cat /work/line.$2)\"" 2>&1; }
no_key_yet() { [ -z "$(ls /etc/ringmaster/computer/keys)" ]; }
listens() { bash -c "exec 3<>/dev/tcp/$1/2222" 2>/dev/null; }
hostkey() { echo "[$OWN]:2222 $(cut -d' ' -f1,2 /etc/ringmaster/computer/host_key.pub)" > /keys/known; }

# --- Linux -------------------------------------------------------------------------------------------------------------------
network() { # studio and the neighbour, each a machine of its own
  local n; for n in studio lan; do ip netns add $n; ip -n $n link set lo up; done
  ip link add tailscale0 type veth peer name ts0 netns studio
  ip link add eth0 type veth peer name eth0 netns lan
  ip addr add $OWN/32 dev tailscale0; ip link set tailscale0 up; ip route add 100.64.0.0/29 dev tailscale0
  ip -n studio addr add $STUDIO/32 dev ts0; ip -n studio addr add $OTHER/32 dev ts0; ip -n studio link set ts0 up; ip -n studio route add $OWN/32 dev ts0
  ip addr add 192.168.77.1/24 dev eth0; ip link set eth0 up
  ip -n lan addr add 192.168.77.2/24 dev eth0; ip -n lan link set eth0 up; ip -n lan route add $OWN/32 via 192.168.77.1
}
from() { # <address> <key> <login> [ssh options and command]
  local a="$1" k="$2" l="$3"; shift 3
  timeout 20 ip netns exec studio ssh -F none -i /keys/$k -b "$a" -p 2222 -o BatchMode=yes -o IdentitiesOnly=yes -o UserKnownHostsFile=${KNOWN:-/keys/known} \
    -o StrictHostKeyChecking=yes -o GlobalKnownHostsFile=/dev/null -o ConnectTimeout=4 "$l@$OWN" "$@" 2>&1
}
neighbour() { timeout 3 ip netns exec lan bash -c "exec 3<>/dev/tcp/$1/2222" 2>&1; echo "exit $?"; }
# every file, link and unit setting that matters, to compare before and after
everything() { find /etc /usr /root /home /var/lib -xdev \( -type f -o -type l \) ! -path '/etc/ssh/ssh_host*' ! -path /etc/hosts ! -path /etc/hostname ! -path /etc/resolv.conf ! -path '/var/lib/systemd/*' ! -path '/var/lib/sudo/*' ! -name .sudo_as_admin_successful ! -name .bash_history -printf '%p %s %m %u %l %T@\n' | sort; find /etc /usr -xdev -type d -printf '%p %m %u %g\n' | sort; nft list ruleset; systemctl list-unit-files --no-legend | sort; }

linux1() {
  stand_ins /usr/bin/tailscale; network
  useradd -m -s /bin/bash -G sudo pat; echo pat:pat-password | chpasswd
  line > /work/line.studio; line stranger > /work/line.stranger; chmod 644 /work/line.*
  # this computer's own approval keys share /etc/ringmaster, and /usr/local/bin can have settings of its own
  mkdir /etc/ringmaster; echo '{}' > /etc/ringmaster/press-keys.json; chmod 1755 /usr/local/bin
  local out was; was="$(everything)"
  same_as_before() { [ "$(everything)" = "$was" ] || { diff <(echo "$was") <(everything); return 1; }; }

  echo '-- it stops before changing anything'
  want 'saying no' 'Nothing on this computer has changed.' "$(paste n studio)"
  touch /ts/off; want 'Tailscale is off' '2. Sign in with studio’s account: sudo tailscale up' "$(paste y studio)"; rm /ts/off
  echo 1.88.4 > /ts/version; want 'Tailscale is too old' 'needs Tailscale 1.96 or newer. This computer has 1.88.' "$(paste y studio)"; echo 1.96.2 > /ts/version
  touch /ts/unreachable; want 'studio is off' 'Can’t reach studio over Tailscale.' "$(paste y studio)"; rm /ts/unreachable
  python3 -c "import socket,time; s=socket.create_server(('192.168.77.1',2222)); time.sleep(8)" & sleep 1
  want 'the port is taken, on any address' 'already uses port 2222' "$(paste y studio)"; wait $!
  t 'and nothing changed' same_as_before

  echo '-- it sets up'
  out="$(paste y studio)"; echo "$out" | sed 's/^/      | /'
  want 'the check passed first' ': OK' "$out"
  want 'it finishes' "SSH answers on $OWN, port 2222, and nowhere else" "$out"
  want 'it says Tailscale SSH is on' 'sudo tailscale set --ssh=false' "$out"
  want 'and how to undo it' 'To undo all of this, run: sudo ringmaster-computer remove' "$out"
  hostkey
  t 'no login has a key' no_key_yet
  t 'the server’s key is root’s alone' test "$(stat -c '%a %U' /etc/ringmaster/computer/host_key)" = '600 root'

  echo '-- who gets in (rm-tally stands for a project’s login, which T988 makes)'
  useradd -m -p '*' -s /bin/bash rm-tally
  want 'studio, before any project is approved' 'Permission denied (publickey)' "$(from $STUDIO studio rm-tally id -un)"
  cp /etc/ringmaster/computer/studio_key /etc/ringmaster/computer/keys/rm-tally
  want 'studio’s key from studio’s address gets in' 'rm-tally' "$(from $STUDIO studio rm-tally id -un)"
  want 'another key' 'Permission denied (publickey)' "$(from $STUDIO stranger rm-tally id -un)"
  want 'a password isn’t offered' 'Permission denied (publickey)' "$(from $STUDIO studio rm-tally -o BatchMode=no -o PubkeyAuthentication=no -o PreferredAuthentications=password,keyboard-interactive id -un </dev/null)"
  want 'studio’s key from another device on the tailnet' 'Permission denied (publickey)' "$(from $OTHER studio rm-tally id -un)"
  cp /etc/ringmaster/computer/studio_key /etc/ringmaster/computer/keys/root; want 'root, even with a key file' 'Permission denied (publickey)' "$(from $STUDIO studio root id -un)"; rm /etc/ringmaster/computer/keys/root
  cp /etc/ringmaster/computer/studio_key /etc/ringmaster/computer/keys/pat; want 'the person’s own login, even with a key file' 'Permission denied (publickey)' "$(from $STUDIO studio pat id -un)"; rm /etc/ringmaster/computer/keys/pat
  want 'a connection passed on through it' 'open failed' "$(from $STUDIO studio rm-tally -W 192.168.77.2:80)"
  want 'a port opened on it' 'remote port forwarding failed' "$(from $STUDIO studio rm-tally -o ExitOnForwardFailure=yes -R 3000:127.0.0.1:3000 id -un)"
  want 'a terminal' 'PTY allocation request failed' "$(from $STUDIO studio rm-tally -tt id -un)"
  echo "[$OWN]:2222 $(cut -d' ' -f1,2 /keys/stranger.pub)" > /keys/wrong
  want 'studio refuses a server with another key' 'Host key verification failed' "$(KNOWN=/keys/wrong from $STUDIO studio rm-tally id -un)"

  echo '-- the local network'
  want 'a neighbour, at the Tailscale address, times out' 'exit 124' "$(neighbour $OWN)"
  want 'a neighbour, at the local address, times out' 'exit 124' "$(neighbour 192.168.77.1)"
  nft delete table inet ringmaster
  want '(without the rule that neighbour gets through, so the rule is what stops it)' 'exit 0' "$(neighbour $OWN)"
  want '(and at the local address nothing listens anyway)' 'refused' "$(neighbour 192.168.77.1)"
  systemctl restart ringmaster-ssh
  t 'starting the SSH server puts the rule back first' soon listens $OWN; want 'so the neighbour is out' 'exit 124' "$(neighbour $OWN)"
  systemctl start nftables; t '(another firewall starting clears the rule)' not nft list table inet ringmaster
  t 'and it’s back within a minute' soon nft list table inet ringmaster; want 'so the neighbour is out again' 'exit 124' "$(neighbour $OWN)"
  systemctl stop nftables; t 'studio still gets in' from $STUDIO studio rm-tally true

  echo '-- no Tailscale address'
  ip addr del $OWN/32 dev tailscale0; : > /ts/address; systemctl restart ringmaster-ssh; sleep 6
  t 'it doesn’t start' not pgrep -f 'sshd.*ringmaster'
  touch /ts/wait-lies; soon sh -c 'journalctl -u ringmaster-ssh | grep "ListenAddress" >/dev/null'
  t 'nor when Tailscale says it’s ready and gives none' not pgrep -f 'sshd.*ringmaster'
  t 'nothing listens on 2222 anywhere' test -z "$(ss -Hltn 'sport = :2222')"
  rm /ts/wait-lies; ip addr add $OWN/32 dev tailscale0; ip route replace 100.64.0.0/29 dev tailscale0; echo $OWN > /ts/address
  t 'it starts by itself once the address is there' soon from $STUDIO studio rm-tally true

  echo '-- pasting again'
  out="$(paste y studio)"; want 'the same line is fine' 'and nowhere else' "$out"
  t 'with the same server key, and the login’s key still there' from $STUDIO studio rm-tally true
  want 'another Ringmaster’s line isn’t' 'already runs jobs for another Ringmaster' "$(paste y stranger)"
  echo "$was" > /work/was
  finish 'Linux, before the restart'
}
linux2() { # after the computer restarts: the script isn't run again
  network
  t 'after a restart it comes back by itself' soon from $STUDIO studio rm-tally true
  want 'with the rule' 'exit 124' "$(neighbour $OWN)"
  echo '-- the undo'
  want 'saying no' 'Nothing was removed.' "$(su pat -c 'cd; python3 /work/type.py n sudo -p "Password for this computer: " ringmaster-computer remove')"
  t 'leaves it running' listens $OWN
  local out; out="$(su pat -c 'cd; python3 /work/type.py y sudo -p "Password for this computer: " ringmaster-computer remove')"; echo "$out" | sed 's/^/      | /'
  want 'it says so' 'Nothing answers on port 2222' "$out"
  t 'nothing listens' test -z "$(ss -Hltn 'sport = :2222')"
  userdel -r rm-tally 2>/dev/null
  t 'every file, unit and rule is as it was before the line' bash -c 'diff <(grep -vE "^/etc/(passwd|shadow|group|gshadow|subuid|subgid)-? " /work/was) <('"$(declare -f everything)"'; everything | grep -vE "^/etc/(passwd|shadow|group|gshadow|subuid|subgid)-? ")'
  want 'a second undo' 'nothing of Ringmaster’s to remove' "$(ringmaster-computer remove 2>&1; bash /work/join.sh remove 2>&1)"
  echo '-- when it can’t finish'
  sed -i 's/^  wait) /  wait) exit 1 ;;\n  oldwait) /' /usr/bin/tailscale
  out="$(paste y studio)"; want 'it says so, with the undo' 'That didn’t finish. To undo what it did, run: sudo /etc/ringmaster/computer/ringmaster-computer remove' "$out"
  python3 -c "import socket,time; s=socket.create_server(('$OWN',2222)); time.sleep(20)" & sleep 1
  out="$(echo y | /etc/ringmaster/computer/ringmaster-computer remove 2>&1)"; kill $!
  want 'which works, even with another program on port 2222 by then' 'Something else on this computer uses port 2222' "$out"; want 'and finishes' 'files are gone' "$out"
  t 'and leaves nothing' not ls /etc/ringmaster/computer /usr/local/bin/ringmaster-computer /etc/systemd/system/ringmaster-ssh.service
  finish 'Linux, after the restart'
}

# --- the Mac's side, with stand-ins ------------------------------------------------------------------------------------------
mac1() {
  stand_ins /Applications/Tailscale.app/Contents/MacOS/Tailscale
  mkdir -p /pf /Library/LaunchDaemons /var/run
  printf '#!/bin/bash\necho Darwin\n' > /usr/bin/uname; rm -f /bin/uname; ln -s /usr/bin/uname /bin/uname
  echo utun4 > /ts/tunnel; printf 'scrub-anchor "com.apple/*" all fragment reassemble\nanchor "com.apple/*" all\n' > /pf/main; cp /pf/main /pf/apple
  rm -f /sbin/ifconfig
  cat > /sbin/ifconfig <<'S'
#!/bin/bash
printf 'lo0: flags=8049<UP,LOOPBACK>\n\tinet 127.0.0.1 netmask 0xff000000\nutun0: flags=8051<UP>\n\tinet6 fe80::1%%utun0\nen0: flags=8863<UP>\n\tinet 192.168.77.1 netmask 0xffffff00\n'
[ ! -s /ts/address ] || printf '%s: flags=8051<UP>\n\tinet %s --> %s netmask 0xffffffff\n' "$(cat /ts/tunnel)" "$(cat /ts/address)" "$(cat /ts/address)"
S
  cat > /sbin/pfctl <<'S'
#!/bin/bash
echo "$*" >> /pf/log
case "$*" in
  '-s info') [ -e /pf/on ] && echo 'Status: Enabled for 0 days' || echo 'Status: Disabled' ;;
  '-s rules') cat /pf/main ;;
  '-a com.apple/ringmaster -s rules') cat /pf/rules 2>/dev/null; true ;;
  '-a com.apple/ringmaster -f '*) cp "$4" /pf/rules ;;
  '-a com.apple/ringmaster -F all') rm -f /pf/rules ;;
  -E) touch /pf/on; printf 'No ALTQ support in kernel\npf enabled\nToken : 1234567890\n' >&2 ;;
  '-X 1234567890') rm -f /pf/on ;;
  *) exit 64 ;;
esac
S
  # keeps the job running until it's booted out, as KeepAlive does; its last process is the job itself
  cat > /sbin/launchctl <<'S'
#!/bin/bash
case "$1 $2" in
  'bootstrap system') [ ! -e /pf/job ] || exit 5; python3 /work/launchd.py "$3" </dev/null >/dev/null 2>&1 & echo $! > /pf/job ;;
  'bootout system/dev.ringmaster.ssh') [ -e /pf/job ] || exit 3; kill "$(cat /pf/job)"; rm /pf/job; sleep 1 ;;
  *) exit 64 ;;
esac
S
  cat > /work/launchd.py <<'S'
import os, plistlib, signal, subprocess, sys, time
p = plistlib.load(open(sys.argv[1], 'rb')); assert p['RunAtLoad'] and p['KeepAlive'] and p['Label'] == 'dev.ringmaster.ssh'
job = None
def end(*_):
    if job: os.killpg(job.pid, signal.SIGTERM)
    sys.exit(0)
signal.signal(signal.SIGTERM, end)
until = time.time() + 900
while time.time() < until:
    job = subprocess.Popen(p['ProgramArguments'], stderr=open(p['StandardErrorPath'], 'a'), start_new_session=True); job.wait(); time.sleep(2)
S
  chmod 755 /usr/bin/uname /sbin/ifconfig /sbin/pfctl /sbin/launchctl
  ip link add tun9 type dummy; ip addr add $OWN/32 dev tun9; ip addr add $STUDIO/32 dev tun9; ip addr add $OTHER/32 dev tun9; ip link set tun9 up; ip link set lo up
  adduser -D -s /bin/bash pat; echo pat:pat-password | chpasswd 2>/dev/null; echo 'pat ALL=(ALL) ALL' > /etc/sudoers.d/pat
  adduser -D -s /bin/bash rm-tally; sed -i 's/^rm-tally:!/rm-tally:*/' /etc/shadow
  sed 's/sha256sum/shasum -a 256/' /work/line | sed "s|KEY|$(cut -d' ' -f1,2 /keys/studio.pub)|" > /work/line.studio; chmod 644 /work/*
  as() { timeout 20 ssh -F none -i /keys/$2 -b $1 -p 2222 -o BatchMode=yes -o IdentitiesOnly=yes -o UserKnownHostsFile=/keys/known -o StrictHostKeyChecking=yes -o ConnectTimeout=4 rm-tally@$OWN id -un 2>&1; }
  rules() { cat /pf/rules; }

  chown pat /usr/local/bin # as Homebrew does on an Intel Mac
  echo "-- bash $BASH_VERSION"
  touch /ts/off; want 'Tailscale is off' 'someone has to sign in before it can take jobs' "$(paste y studio)"; rm /ts/off
  local out; out="$(paste y studio)"; echo "$out" | sed 's/^/      | /'
  want 'it finishes' "SSH answers on $OWN, port 2222, and nowhere else" "$out"
  want 'the undo is given by its whole path' 'run: sudo /etc/ringmaster/computer/ringmaster-computer remove' "$out"
  t 'with nothing put in a folder a person owns, which stays theirs' test ! -e /usr/local/bin/ringmaster-computer -a "$(stat -c %U /usr/local/bin)" = pat
  hostkey; cp /etc/ringmaster/computer/studio_key /etc/ringmaster/computer/keys/rm-tally
  want 'studio’s key from studio’s address gets in' rm-tally "$(as $STUDIO studio)"
  want 'another key' 'Permission denied (publickey)' "$(as $STUDIO stranger)"
  want 'studio’s key from another address' 'Permission denied (publickey)' "$(as $OTHER studio)"
  want 'the rules are by interface' 'block drop in quick on ! utun4 proto tcp from any to any port 2222' "$(rules)"
  t 'and name no address' not grep -E '[0-9]+\.[0-9]+\.' /pf/rules
  echo utun7 > /ts/tunnel; t 'the tunnel’s number changes: the rules follow' soon grep 'on ! utun7' /pf/rules
  t 'and the server is back' soon listens $OWN
  want 'a login’s own requests keep state, so their replies get in' 'pass out proto { tcp, udp } from any to any user rm-tally keep state' "$(rules)"
  want 'a login gets its inbound rule' 'block drop in quick on ! lo0 proto { tcp, udp } from any to any user rm-tally' "$(rules)"
  rm /pf/rules; t 'the rules are lost: they are loaded again' soon test -s /pf/rules
  rm /pf/on; t 'pf is turned off: it is on again' soon test -e /pf/on
  t 'and the server is back' soon listens $OWN
  sed -i '/^anchor/d' /pf/main; t 'the Mac’s own rules no longer call ours, which are still loaded: the server stops' soon not listens $OWN; sleep 5; t 'and stays off' not listens $OWN
  t '(ours were loaded all along)' test -s /pf/rules
  cp /pf/apple /pf/main; t 'until they do' soon listens $OWN
  : > /ts/address; t 'no Tailscale address: the server stops' soon not listens $OWN; sleep 5; t 'and stays off' not listens $OWN
  echo $OWN > /ts/address; t 'and starts by itself when it’s back' soon listens $OWN
  out="$(su pat -c 'cd; python3 /work/type.py y sudo -p "Password for this computer: " /etc/ringmaster/computer/ringmaster-computer remove')"; echo "$out" | sed 's/^/      | /'
  want 'the undo finishes' 'files are gone' "$out"
  t 'nothing of it is left' not ls /etc/ringmaster /usr/local/bin/ringmaster-computer /Library/LaunchDaemons/dev.ringmaster.ssh.plist /var/run/ringmaster-pf.token /var/log/ringmaster-ssh.log /pf/rules
  t 'and pf is as off as it was' not test -e /pf/on
  finish 'Mac, with stand-ins'
}

# --- on the machine that runs it ------------------------------------------------------------------------------------------
case "${1:-}" in linux1|linux2|mac1) "$1" ;; esac
W="$(mktemp -d)"; N="ringmaster-join-$$"
trap 'docker rm -f $N-linux $N-mac >/dev/null 2>&1; rm -rf "$W"' EXIT
# systemd without --privileged, so /proc/sys stays read-only and its start can't set this machine's kernel settings
docker build -q -t ringmaster-join-linux - >/dev/null <<'D' || exit 1
FROM ubuntu:24.04
RUN apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -qy --no-install-recommends systemd systemd-sysv dbus sudo openssh-server nftables iproute2 python3 procps && systemctl disable ssh.socket ssh.service nftables.service && rm -rf /var/lib/apt/lists
CMD ["/bin/sh", "-c", "mount -o remount,rw /sys/fs/cgroup && exec /sbin/init"]
D
docker build -q -t ringmaster-join-mac - >/dev/null <<'D' || exit 1
FROM bash:3.2
RUN apk add -q openssh sudo python3 iproute2 perl-utils && ln -sf /usr/local/bin/bash /bin/bash
D
cp "$HERE/join.sh" "$HERE/sandbox.sh" "$W/"
node --input-type=module -e 'import { pathToFileURL } from "node:url"; import { createHash } from "node:crypto"; import fs from "node:fs";
const { joinLine } = await import(pathToFileURL(process.argv[1] + "/line.mjs"));
console.log(joinLine({ commit: "b".repeat(40), sum: createHash("sha256").update(fs.readFileSync(process.argv[1] + "/join.sh")).digest("hex"), host: process.argv[2], key: "KEY", mac: false }));' "$HERE" "$HOST" > "$W/line" || exit 1
linux() {
  local i s bad=0
  docker run -d --name "$N-linux" --hostname localhost --network none --cap-add SYS_ADMIN --cap-add NET_ADMIN --security-opt apparmor=unconfined --security-opt seccomp=unconfined \
    --cgroupns private --tmpfs /run --tmpfs /run/lock --tmpfs /tmp:exec,mode=1777 ringmaster-join-linux >/dev/null || return 1
  up() {
    for i in $(seq 30); do s="$(docker exec "$N-linux" systemctl is-system-running 2>/dev/null)"; case "$s" in running|degraded) return 0 ;; esac; sleep 1; done
    echo "FAIL  systemd didn't start: $s"; docker logs "$N-linux" 2>&1 | tail -20; return 1
  }
  up && docker cp -q "$W" "$N-linux:/work" && docker exec "$N-linux" chmod 755 /work || return 1
  docker exec "$N-linux" bash /work/sandbox.sh linux1 || bad=1
  docker restart "$N-linux" >/dev/null; up || return 1
  docker exec "$N-linux" bash /work/sandbox.sh linux2 || bad=1
  return $bad
}
mac() {
  docker run -d --name "$N-mac" --network none --cap-add NET_ADMIN ringmaster-join-mac sleep 1200 >/dev/null &&
    docker cp -q "$W" "$N-mac:/work" && docker exec "$N-mac" chmod 755 /work && docker exec "$N-mac" bash /work/sandbox.sh mac1
}
mac > "$W.mac" 2>&1 & M=$!
bad=0; linux || bad=1
wait $M || bad=1; cat "$W.mac"; rm -f "$W.mac"
exit $bad
