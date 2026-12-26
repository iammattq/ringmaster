#!/usr/bin/env python3
"""T1056: the install line on bare Ubuntu, Arch and Fedora computers, for real, from the question to the code. On the PC:
  ringmaster heavy t1056-run --kind capture --on pc --out <dir> python3 board/e2e/t1056-run.py [ubuntu ubuntu-again ubuntu-ssh-on ubuntu-own-mask arch fedora]
Each computer is a throwaway container with its own systemd, and the packages it downloads are the real ones: the
distro's, NodeSource's, npm's and Tailscale's. `ubuntu-again` is where a run before stopped halfway: NodeSource is
added, the distro's own Node and npm are still there, and the SSH server is unpacked, masked and not configured. `ubuntu-ssh-on` is where the person then finished that install themselves and turned SSH on, with
ssh.socket still masked; `ubuntu-own-mask` is where they masked SSH themselves before there was a server. The Ringmaster is
another container with a scratch board (t1056-studio.mjs).
Nothing on the machine that runs it changes, and the containers and their network go when it ends.
Stand-ins, put in the moment the real program is there: Tailscale (signed in to a made-up network; no account is touched),
curl for the board's address and for join.sh on GitHub, and git for the public repo's list of commits. Everything else that
curl or git is asked goes to the real one.
Out: terminal-<system>.txt, what the person saw, and at its end how this computer's own SSH is left; frames.json, the parts of Ubuntu's that t1056-terminal.mjs makes pictures of."""
import json, os, pty, re, select, signal, subprocess, sys, tempfile, time

ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), '../..'))
OUT = os.environ.get('HEAVY_OUT') or tempfile.mkdtemp()
NET = f't1056-{os.getpid()}'
HOST = 'studio.example-tail.ts.net'
# policy-rc.d: the image's own, which stops every service from starting as its package goes in; a real computer has none.
# tzdata: a computer that somebody set up knows its time zone, and apt asks for it where it doesn't
SETUP = {
    'ubuntu': '''FROM ubuntu:24.04
RUN apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -qy --no-install-recommends systemd systemd-sysv dbus sudo tzdata && rm -rf /var/lib/apt/lists /usr/sbin/policy-rc.d''',
    'arch': '''FROM archlinux:latest
RUN pacman -Syu --noconfirm --needed sudo''',
    'fedora': '''FROM fedora:44
RUN dnf -qy install systemd sudo passwd''',
}
SETUP['ubuntu-again'] = SETUP['ubuntu'] + '''
RUN apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -qy --no-install-recommends curl ca-certificates nodejs npm && curl -fsSL https://deb.nodesource.com/setup_22.x | bash -'''
SETUP['ubuntu-ssh-on'] = SETUP['ubuntu-own-mask'] = SETUP['ubuntu']
# the person, another one with nothing of their own, and a Tailscale service that needs no device of the machine's. The
# person's own curl settings lead nowhere, so a download that reads them fails
COMMON = r'''
RUN useradd -m -s /bin/bash pat && echo pat:pat-password | chpasswd && useradd -m -s /bin/bash other && echo 'proxy = http://127.0.0.1:9' > /home/pat/.curlrc && echo 'pat ALL=(ALL) ALL' > /etc/sudoers.d/pat && \
  mkdir -p /etc/systemd/system/tailscaled.service.d /ts && chmod 777 /ts && \
  printf '[Service]\nExecStart=\nExecStart=/usr/sbin/tailscaled --tun=userspace-networking --no-logs-no-support --state=mem: --socket=/run/tailscale/tailscaled.sock\n' > /etc/systemd/system/tailscaled.service.d/test.conf
CMD ["/bin/sh", "-c", "mount -o remount,rw /sys/fs/cgroup && exec $(command -v init || echo /usr/lib/systemd/systemd)"]
'''
peer = lambda n, ip, **more: {'DNSName': f'{n}.example-tail.ts.net.', 'UserID': 9, 'Online': True, 'TailscaleIPs': [ip], **more}
STATUS = {'BackendState': 'Running', 'Self': {'DNSName': 'workshop.example-tail.ts.net.', 'UserID': 1}, 'Peer': {
    'a': peer('studio', '100.64.0.1', Tags=['tag:board']), 'b': peer('printer', '100.64.0.3', Tags=['tag:printer']), 'c': peer('sams-friend', '100.64.0.4', UserID=2)}}
STAND = {
    'tailscale': '''#!/bin/bash
case "$*" in
  version) exec /opt/real/tailscale version ;;
  up) printf '\\nTo authenticate, visit:\\n\\n\\thttps://login.tailscale.com/a/1234567890\\n\\n'; sleep 1; echo Success.; echo Running > /ts/state ;;
  'status --json --peers=false') systemctl is-active -q tailscaled || exit 1; printf '{\\n  "BackendState": "%s"\\n}\\n' "$(cat /ts/state 2>/dev/null || echo NeedsLogin)" ;;
  'status --json') cat /work/status.json ;;
  'ip -4') echo 100.64.0.9 ;; 'ip -4 HOST') echo 100.64.0.1 ;;
  ping*|wait|status) ;; 'debug prefs') echo '{}' ;;
  *) exit 64 ;;
esac
'''.replace('HOST', HOST),
    # the board's address, only at the one Tailscale gives for it, goes to its container over HTTP. By number: Arch's and
    # Fedora's systemd-resolved asks no DNS server about a name of one word
    'curl': '''#!/bin/bash
url="" a=() skip=0
for x in "$@"; do
  case "$x" in https://HOST/*) url="$x"; x="http://STUDIO/${x#https://HOST/}" ;; esac
  if [ "$x" = --proto ]; then skip=1; elif [ "$skip" = 1 ]; then skip=0; elif [ "$x" != --proto==https ] && [ "$x" != =https ]; then a+=("$x"); fi
done
case "$*" in
  *https://raw.githubusercontent.com/iammattq/ringmaster/COMMIT/core/join/join.sh*) while [ $# -gt 0 ]; do [ "$1" != -o ] || exec cp /work/join.sh "$2"; shift; done; exec cat /work/join.sh ;;
esac
[ -n "$url" ] || exec /opt/real/curl "$@"
case "$*" in *'--resolve HOST:443:100.64.0.1 '*) exec /opt/real/curl "${a[@]}" ;; *) exit 6 ;; esac
'''.replace('HOST', HOST).replace('COMMIT', 'b' * 40),
    'git': '''#!/bin/bash
case "$*" in *'ls-remote https://github.com/iammattq/ringmaster'*) printf '%s\\trefs/heads/main\\n' COMMIT ;; *) exec /opt/real/git "$@" ;; esac
'''.replace('COMMIT', 'b' * 40),
    # each stand-in, the moment the package is there, and again if an update brings a new one
    'watch': '''#!/bin/bash
mkdir -p /opt/real
while :; do for p in tailscale curl git; do
  # by its first two letters: a bare Arch has no cmp
  [ -x /usr/bin/$p ] && IFS= read -r -n 2 is </usr/bin/$p 2>/dev/null
  if [ -x /usr/bin/$p ] && [ "$is" != '#!' ]; then mv -f /usr/bin/$p /opt/real/$p; cp /work/$p /usr/bin/$p; fi
done; sleep 0.05; done
''',
}
fails = 0
def run(*a, limit=120, **k):
    """One command, stopped at its limit: then what it says is its own name"""
    try: return subprocess.run(a, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=limit, **k)
    except subprocess.TimeoutExpired: return subprocess.CompletedProcess(a, 124, f'STUCK: no end after {limit} s: {" ".join(a)[:300]}')
signal.signal(signal.SIGTERM, lambda *_: sys.exit(143)) # so that a stopped run takes its containers away too
signal.signal(signal.SIGHUP, lambda *_: sys.exit(129))
def check(what, ok, got=''):
    global fails
    print(('ok    ' if ok else 'FAIL  ') + what + ('' if ok else f': {got[-1500:]}'), flush=True)
    fails += not ok

# what a person types: a yes to every question, the password, the pick, and nothing else. In order of what is tried
ANSWERS = [(r'1 or 2\? \[1\] $', '2'), (r'\[sudo\] password for pat: ?$', 'pat-password'), (r'Password for this computer: $', 'pat-password'),
    (r'Its number, or its name: $', None), (r'\[y/N\]:? $', 'y'), (r'\[Y/n\] $', 'y'), (r'Enter a number \(default=\d+\): $', '')]
def terminal(box, args, limit=1200, quiet=180):
    """The line, pasted in a terminal of its own, until the code or the end. What it showed, and what was typed.
    Nothing new for `quiet` seconds is a question that nobody answers, or a stuck step: its last lines are said."""
    pid, fd = pty.fork()
    if pid == 0:
        os.execvp('docker', ['docker', 'exec', '-it', '-e', 'TERM=dumb', '-e', 'NO_COLOR=1', '-e', 'COLUMNS=110', '-u', 'pat', '-w', '/home/pat', box, 'bash', '-c', f'cat /work/install.sh | bash -s -- {args}'])
    out, typed, end, seen, last = '', [], time.time() + limit, 0, time.time()
    why = f'not done after {limit} s'
    while time.time() < end:
        if select.select([fd], [], [], 0.3)[0]:
            try: b = os.read(fd, 65536)
            except OSError: break
            if not b: break
            out += re.sub(r'\x1b\[[0-9;?]*[A-Za-z]|\x1b[()][A-Z0-9]|\x1b\][^\x07]*\x07', '', b.decode(errors='replace')).replace('\r\n', '\n'); last = time.time()
            continue
        if time.time() - last > quiet: why = f'nothing new for {quiet} s'; end = 0; continue
        if re.search(r'Your code is \S+\n', out):
            # it waits for the approval now: Ctrl-C, as a person who gives up, and it ends by itself
            os.write(fd, b'\x03'); by = time.time() + 30
            while time.time() < by:
                if select.select([fd], [], [], 0.3)[0]:
                    try:
                        if not os.read(fd, 65536): break
                    except OSError: break
            else: print('STUCK: it did not end after Ctrl-C', flush=True)
            break
        for ask, answer in ANSWERS:
            if re.search(ask, out[seen:]):
                if answer is None: answer = re.findall(r'^ +(\d+)  studio$', out, re.M)[-1]
                typed.append(answer); seen = len(out); last = time.time(); print('  asked:', out.rstrip().split('\n')[-1][-90:], '->', answer if 'assword' not in ask else '(password)', flush=True); os.write(fd, (answer + '\n').encode()); break
    else:
        print(f'STUCK: {why}, at:\n' + '\n'.join(out.rstrip().split('\n')[-12:]), flush=True); out += '\nSTUCK'
    try: os.kill(pid, 15)
    except OSError: pass
    os.close(fd); os.waitpid(pid, 0)
    # a line rewritten in place keeps its last words
    return '\n'.join(l.rstrip('\r').split('\r')[-1].rstrip() for l in out.split('\n')), typed

def sh(box, cmd, user='root'): return run('docker', 'exec', '-u', user, '-w', '/', box, 'bash', '-lc', cmd).stdout.strip()

def studio(work):
    box = f'{NET}-studio'
    r = run('docker', 'run', '-d', '--name', box, '--network', NET, '--network-alias', 'studio', 'node:24-bookworm', 'sleep', '7200', limit=600)
    if r.returncode: sys.exit(r.stdout)
    run('docker', 'exec', box, 'mkdir', '-p', '/h/releases/scratch/board', '/scratch')
    for d in ('core', 'bin', 'playbook', 'package.json', 'test'): run('docker', 'cp', '-q', f'{ROOT}/{d}', f'{box}:/h/releases/scratch/{d}')
    run('docker', 'cp', '-q', f'{ROOT}/board/e2e', f'{box}:/h/releases/scratch/board/e2e')
    run('docker', 'exec', '-d', box, 'sh', '-c', 'node /h/releases/scratch/board/e2e/t1056-studio.mjs > /scratch/log 2>&1')
    for _ in range(60):
        said = sh(box, 'cat /scratch/log')
        if re.search('^ready$', said, re.M): return box
        time.sleep(1)
    sys.exit(f'the board did not start: {said}')

def computer(system, work, board):
    print(f'\n== {system}', flush=True)
    r = run('docker', 'build', '-q', '-t', f't1056-{system}', '-', input=SETUP[system] + COMMON, limit=900)
    if r.returncode: return check('the bare computer was made', False, r.stdout)
    box = f'{NET}-{system}'
    r = run('docker', 'run', '-d', '--name', box, '--hostname', 'workshop', '--network', NET, '--cap-add', 'SYS_ADMIN', '--cap-add', 'NET_ADMIN', '--security-opt', 'apparmor=unconfined', '--security-opt', 'seccomp=unconfined',
        '--cgroupns', 'private', '--tmpfs', '/run', '--tmpfs', '/run/lock', '--tmpfs', '/tmp:exec,mode=1777', f't1056-{system}')
    for _ in range(40):
        up = sh(box, 'systemctl is-system-running')
        if up in ('running', 'degraded'): break
        time.sleep(1)
    else: return check('its systemd started', False, up + run('docker', 'logs', box).stdout)
    # Tailscale's device, made from outside: the bare computer has no `ip`
    r = run('docker', 'run', '--rm', '--network', f'container:{box}', '--cap-add', 'NET_ADMIN', 'alpine:3', 'sh', '-c', 'ip link add tailscale0 type dummy && ip addr add 100.64.0.9/32 dev tailscale0 && ip link set tailscale0 up', limit=300)
    check('it has a tailscale0', r.returncode == 0, r.stdout)
    run('docker', 'cp', '-q', work, f'{box}:/work'); sh(box, 'chmod -R a+rX /work; chmod 755 /work/*')
    print('the name studio here:', sh(box, 'getent hosts studio || echo none; systemctl is-active systemd-resolved').replace('\n', ', '), flush=True)
    had = sh(box, 'for p in node pnpm git curl sshd nft tailscale; do command -v $p; done')
    print('it starts with:', ' '.join(had.split()) or 'none of the programs', flush=True)
    run('docker', 'exec', '-d', box, '/work/watch')

    if system == 'ubuntu-again':
        r = run('docker', 'exec', box, 'apt-get', '-s', 'install', 'nodejs', 'npm')
        check("NodeSource's Node and the distro's npm can't go in together there", r.returncode != 0 and 'npm' in r.stdout, r.stdout)
        print(r.stdout[-600:], flush=True)
    if system in ('ubuntu-again', 'ubuntu-ssh-on'):
        # as install.sh leaves it when apt is stopped there: its note, the mask, and a package dpkg hasn't configured
        r = run('docker', 'exec', box, 'bash', '-ec', """apt-get update -q; apt-get install -qyd --no-install-recommends openssh-server
            install -d -o pat -g pat /home/pat/.local/state/ringmaster; install -o pat -g pat /dev/null /home/pat/.local/state/ringmaster/ssh-masked
            systemctl mask ssh.service ssh.socket; dpkg --unpack /var/cache/apt/archives/*.deb; dpkg-query -W -f='${Status}\\n' openssh-server""", limit=600)
        check('its SSH server is there, unpacked and not configured', r.stdout.endswith('install ok unpacked\n') and sh(box, 'command -v sshd') != '', r.stdout)
    if system == 'ubuntu-ssh-on':
        r = run('docker', 'exec', box, 'bash', '-ec', 'DEBIAN_FRONTEND=noninteractive dpkg --configure -a; systemctl unmask ssh.service; systemctl enable --now ssh.service', limit=600)
        check('the person finished that install and turned SSH on', r.returncode == 0, r.stdout)
    if system == 'ubuntu-own-mask': sh(box, 'systemctl mask ssh.service ssh.socket')
    state = lambda: sh(box, 'for u in ssh.service ssh.socket sshd.service sshd.socket; do echo $u $(systemctl is-enabled $u 2>&1 | tail -1) $(systemctl is-active $u); done')
    before = state()

    out, typed = terminal(box, '')
    ssh = state()
    open(f'{OUT}/terminal-{system}.txt', 'w').write(f'{out}\n\n== not on the screen: systemctl is-enabled and is-active, before the run\n{before}\n== and after it\n{ssh}\n')
    code = re.search(r'Your code is ([2-9A-HJKMNP-Z]{3}-[2-9A-HJKMNP-Z]{3})\n', out)
    check('from the question to the code, in one run', bool(code), out)
    check('with only yeses, the password, one pick and the 2 at the start', typed[0] == '2' and all(a in ('y', '', 'pat-password', re.sub(r'\D', '', a)) for a in typed) and len([a for a in typed if a.isdigit()]) == 2, repr(typed))
    print('typed:', typed, flush=True)
    check('it asked nobody but the one that was picked', 'Reached studio (studio.example-tail.ts.net)' in out and 'Found it' not in out, out)
    log = sh(board, 'cat /scratch/log')
    check('the board has its request', 'workshop (100.64.0.9) asks to join' in log, log)
    if not code:
        print('by name:', sh(box, 'getent hosts studio || echo none; systemctl is-active systemd-resolved'), '\nby number:', sh(box, f'/work/curl -sS -I --max-time 10 --resolve {HOST}:443:100.64.0.1 https://{HOST}/join 2>&1 | head -5'), flush=True)
        return
    check('Node, pnpm, Git and Tailscale answer another person here, who has nothing of their own', len(re.findall(r'^\S*\d+\.\d+', v := sh(box, 'cd; node --version; pnpm --version; /opt/real/git --version | cut -d" " -f3; /opt/real/tailscale version | head -1', 'other'), re.M)) == 4, v)
    print('versions:', ', '.join(v.split('\n')), flush=True)
    if system == 'ubuntu-ssh-on': check('its own SSH is still on, and ssh.socket still masked', 'ssh.service enabled active\nssh.socket masked ' in ssh and ssh == before, ssh)
    elif system == 'ubuntu-own-mask': check("the person's own masks are still there", 'ssh.service masked inactive\nssh.socket masked inactive' in ssh and sh(box, 'command -v sshd') != '', ssh)
    else: check('its own SSH is off, and not masked', not re.search(r' (enabled|masked\S*|alias) |  ?active$| active$', ssh, re.M), ssh)
    if system in ('ubuntu-ssh-on', 'ubuntu-own-mask'): check('the installer showed and ran no systemctl command', not re.search(r'sudo systemctl|The systemctl commands', out), out) # openssh-server's own setup names systemctl when it meets the mask
    print(ssh, flush=True)
    check('no note about a mask is left', sh(box, 'ls /home/pat/.local/state/ringmaster/ssh-masked 2>/dev/null') == '')
    if system == 'ubuntu-again': check('it said that the SSH server was missing', re.search('This computer needs .*an SSH server', out), out)
    check('stopped at the code, it leaves nothing in /tmp', not (left := sh(box, 'ls -A /tmp | grep "^tmp\\."')), left)

    again, typed = terminal(box, '--add')
    code2 = re.search(r'Your code is (\S+)\n', again)
    check('the same again installs nothing, asks for the pick and gives a new code', bool(code2) and code2[1] != code[1] and 'Run ' not in again.split('Looking for')[0] and 'pacman' not in again, again)
    print('typed:', typed, flush=True)
    return out

def frames(out):
    """The parts of the run the brief asks to see, with the package manager's own pages left out."""
    part = lambda a, b: out[(i := out.index(a)):out.index(b, i) + len(b)]
    head = out[:out.index('This adds a computer')]
    return [
        ['choice', head.strip('\n')],
        ['installs', part('This adds a computer', '✓ This computer has what it needs') and '\n\n'.join(p.strip('\n') for p in re.findall(r'(?:^|\n)((?:apt hasn\'t fetched|This distro|This computer (?:needs|isn\'t)|Tailscale is installed, but)[\s\S]*?Run (?:it|these)\? \[y/N\] y)', out))],
        ['pick', part('✓ This computer has what it needs', 'Its number, or its name: ') + re.search(r'Its number, or its name: (\d+)', out)[1]],
        ['name', part('✓ This computer is on Tailscale', 'Go on? [y/N] ') + 'y'],
        ['code', out[out.index('Go on? [y/N] y'):].split('\n', 1)[1].strip('\n')],
    ]

try:
    with tempfile.TemporaryDirectory() as work:
        for name, text in STAND.items(): open(f'{work}/{name}', 'w').write(text)
        json.dump(STATUS, open(f'{work}/status.json', 'w'))
        for f in ('install.sh', 'core/join/join.sh'): open(f'{work}/{os.path.basename(f)}', 'w').write(open(f'{ROOT}/{f}').read())
        # a run that was killed couldn't take its own away
        for kind, off in (('ps', ['rm', '-f']), ('network', ['network', 'rm'])):
            ls = ['ps', '-a', '--format', '{{.Names}}'] if kind == 'ps' else ['network', 'ls', '--format', '{{.Name}}']
            for n in run('docker', *ls).stdout.split():
                m = re.fullmatch(rf't1056-(\d+)(-({"|".join(["studio", *SETUP])}))?', n)
                if m and not os.path.exists(f'/proc/{m[1]}'): run('docker', *off, n)
        run('docker', 'network', 'create', NET)
        board = studio(work)
        at = run('docker', 'inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', board).stdout.strip()
        open(f'{work}/curl', 'w').write(STAND['curl'].replace('STUDIO', at))
        for system in sys.argv[1:] or list(SETUP):
            out = computer(system, work, board)
            if system == 'ubuntu' and out:
                json.dump(frames(out), open(f'{OUT}/frames.json', 'w'), ensure_ascii=False)
                r = run('sh', '-c', f'cd "{ROOT}/board" && pnpm install --frozen-lockfile --silent && node e2e/t1056-terminal.mjs "{OUT}/frames.json"', env={**os.environ, 'HEAVY_OUT': OUT}, limit=300)
                check('its pictures', r.returncode == 0, r.stdout)
finally:
    for n in ['studio', *SETUP]: run('docker', 'rm', '-f', f'{NET}-{n}')
    run('docker', 'network', 'rm', NET)
print(f'\n== {fails} failed')
sys.exit(1 if fails else 0)
