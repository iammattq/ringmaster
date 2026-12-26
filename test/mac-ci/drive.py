#!/usr/bin/env python3
"""Runs a command under a pseudo-terminal and plays the new user at its keyboard (T279, test/mac-ci/check.sh).

  drive.py setup --log <file> --folder <dir> [--timeout <s>] -- <command…>
      The install and the setup in plain mode (NO_COLOR): answers every [y/N] and [Y/n] with y, the setup's folder
      question with <dir>, Homebrew's installer's "Press RETURN/ENTER to continue" with enter, a key line with enter
      when it offers enter, else with s when it offers a skip, else with a when it offers lettered options (a is the
      first, the default: where members run, T393), else with y. A key line with none of them (only "r check again"
      or "r run it again": something the setup can't go on without) is a failure: it answers q and says which. A
      password prompt is a failure too (sudo must not ask), and so is a [y/n] question on a line of its own (Homebrew's
      own ask, T398: the install asks once, then runs Homebrew with no terminal). No output for --idle seconds
      (default 300) is a failure that names the screen it stalled on (the setup's last page heading, or install.sh
      before it) and its last line. Exits 0 when the command exited 0 and the setup reached its done page
      ("4 of 4 · done"); each answer is printed as it is given.

  drive.py tui --log <file> [--cols 100] [--rows 30] [--timeout <s>] -- <command…>
      The setup's screen: waits for its first page (the alternate screen, then the welcome's "enter begin"), presses q,
      and exits 0 when the command then exits 0 within 20 s, having given the terminal back (left the alternate screen).

Both print what the command prints and keep it, raw, in --log. Python 3.9 or newer, the standard library only (macOS's
/usr/bin/python3 with Xcode's tools, or a distro's python3).
"""
import argparse
import errno
import fcntl
import os
import pty
import re
import select
import signal
import struct
import sys
import termios
import time

ANSI = re.compile(r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b[@-_]")


def plain(text):
    """Text without escape sequences or carriage returns."""
    return ANSI.sub("", text).replace("\r", "")


def answer(tail, folder, prev=""):
    """What to type at the unfinished last line `tail` (`prev`, the line before it): (keys, what) or None when it isn't
    a question. keys None with what set: a failure (the question can't be answered yes)."""
    t = plain(tail)
    # Homebrew's installer asks on a whole line (echo), then reads one key
    if not t.strip() and re.search(r"Press RETURN/ENTER to continue[^\n]*:\s*$", plain(prev)):
        return "", "enter to Homebrew's installer: Press RETURN/ENTER to continue"
    # a question on a whole line, reading a key (Homebrew's "Do you want to proceed with the installation? [y/n]"):
    # one the install shouldn't ask (T398)
    if not t.strip() and re.search(r"\[y/n\]\s*$", plain(prev)):
        return None, f"asked a question the install shouldn't ask: {plain(prev).strip()}"
    if re.search(r"\[y/N\] $", t) or re.search(r"\[Y/n\] $", t):
        return "y", f"y to: {t.strip()}"
    if re.search(r"[Pp]assword[^:\n]*: ?$", t):
        return None, f"asked for a password: {t.strip()}"
    m = re.match(r"^ {8}\[([^\]]*)\] $", t)
    if m:
        # a folder is offered as a path; anything else (this computer's name, T961) is taken as offered
        if m.group(1) and m.group(1)[0] not in "~/":
            return "", f"enter, taking the offered {m.group(1)}"
        return folder, f"the folder {folder} (offered {m.group(1)})"
    m = re.match(r"^ {8}(.+): $", t)
    if m:
        opts = [o.strip() for o in m.group(1).split("·")]
        keys = {o.split(" ", 1)[0]: o for o in opts}
        if "enter" in keys:
            return "", f"enter to: {keys['enter']}"
        if "s" in keys:
            return "s", f"s to: {keys['s']}"
        if "a" in keys:
            return "a", f"a to: {m.group(1)}"
        if "y" in keys:
            return "y", f"y to: {m.group(1)}"
        return None, f"the setup can't go on: {m.group(1)}"
    return None


HEADING = re.compile(r"^(\S.*?)  \((\d+ of \d+[^)]*)\)$", re.M)


def where(text):
    """The screen the output `text` is on: the setup's last page heading ("members  (2 of 4 · members)"), or install.sh
    before the setup; and its last line with words on it."""
    t = plain(text)
    heads = HEADING.findall(t)
    screen = f"the setup's page {heads[-1][0]} ({heads[-1][1]})" if heads else "install.sh, before the setup"
    lines = [l.strip() for l in t.split("\n") if l.strip()]
    return screen, lines[-1] if lines else "(nothing printed)"


def spawn(cmd, cols=None, rows=None):
    pid, fd = pty.fork()
    if pid == 0:
        if cols and rows:
            fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
        try:
            os.execvp(cmd[0], cmd)
        except OSError as e:
            sys.stderr.write(f"drive.py: {cmd[0]}: {e}\n")
            os._exit(127)
    return pid, fd


def read(fd, wait):
    """Bytes from the terminal within `wait` seconds: b"" for none yet, None once it has closed."""
    r, _, _ = select.select([fd], [], [], wait)
    if not r:
        return b""
    try:
        data = os.read(fd, 65536)
    except OSError as e:
        if e.errno == errno.EIO:
            return None
        raise
    return data or None


def finish(pid, grace):
    """The command's exit code, waiting up to `grace` seconds, then killing it (and returning None)."""
    end = time.time() + grace
    while time.time() < end:
        done, status = os.waitpid(pid, os.WNOHANG)
        if done:
            return os.waitstatus_to_exitcode(status)
        time.sleep(0.1)
    try:
        os.kill(pid, signal.SIGKILL)
        os.waitpid(pid, 0)
    except OSError:
        pass
    return None


def setup(o):
    pid, fd = spawn(o.cmd)
    log = open(o.log, "wb")
    out, tail, prev, answered, said = b"", "", "", None, []
    start = last = time.time()
    failed = None
    while True:
        data = read(fd, 0.5)
        now = time.time()
        if data is None:
            break
        if data:
            last = now
            log.write(data); log.flush()
            sys.stdout.buffer.write(data); sys.stdout.flush()
            out += data
            text = data.decode("utf-8", "replace")
            lines = (prev + "\n" + tail + text).rsplit("\n", 2)
            prev, tail = lines[-2], lines[-1]
            answered = None
            continue
        if now - start > o.timeout:
            failed = f"still running after {o.timeout} s"
            break
        if now - last > o.idle:
            screen, line = where(out.decode("utf-8", "replace"))
            failed = f"no output for {o.idle:g} s, on {screen}, at: {line}"
            break
        # quiet for half a second: a question waits on the last, unfinished line
        at = prev + "\n" + tail
        if answered == at or not at.strip():
            continue
        a = answer(tail, o.folder, prev)
        if a is None:
            continue
        keys, what = a
        answered = at
        if keys is None:
            failed = what
            break
        said.append(what)
        print(f"\n[drive.py] answered {what}", flush=True)
        os.write(fd, (keys + "\n").encode())
    if failed:
        print(f"\n[drive.py] FAILED: {failed}", flush=True)
        try:
            os.write(fd, b"q\n")
        except OSError:
            pass
        # what it says as it ends (up to 5 s), into the output and the log
        end = time.time() + 5
        while time.time() < end:
            data = read(fd, 0.2)
            if data is None:
                break
            if data:
                log.write(data); log.flush()
                sys.stdout.buffer.write(data); sys.stdout.flush()
        log.close()
        finish(pid, 5)
        return 1
    code = finish(pid, 30)
    log.close()
    text = plain(out.decode("utf-8", "replace"))
    print(f"\n[drive.py] exited {code}; answers given: {len(said)}", flush=True)
    for s in said:
        print(f"[drive.py]   {s}")
    if code != 0:
        print(f"[drive.py] FAILED: the command exited {code}")
        return 1
    # plain mode's done page is headed "done  (4 of 4 · done)"; the full screen says "Ringmaster is set up." as it goes
    if "4 of 4 · done" not in text and "Ringmaster is set up." not in text:
        print("[drive.py] FAILED: the setup never reached its done page (4 of 4 · done)")
        return 1
    return 0


def tui(o):
    pid, fd = spawn(o.cmd, o.cols, o.rows)
    log = open(o.log, "wb")
    out = b""
    start = time.time()
    pressed = None
    while True:
        data = read(fd, 0.2)
        if data is None:
            break
        if data:
            log.write(data); log.flush()
            out += data
        text = out.decode("utf-8", "replace")
        if pressed is None and "\x1b[?1049h" in text and "begin" in plain(text):
            print(f"[drive.py] the first page is drawn ({len(out)} bytes in {time.time() - start:.1f} s): pressing q", flush=True)
            pressed = len(out)
            os.write(fd, b"q")
        if pressed is None and time.time() - start > o.timeout:
            print(f"[drive.py] FAILED: no first page within {o.timeout} s; it printed:\n{plain(text)[-2000:]}")
            finish(pid, 0)
            return 1
        if pressed is not None and time.time() - start > o.timeout + 20:
            print("[drive.py] FAILED: still running 20 s after q")
            finish(pid, 0)
            return 1
    code = finish(pid, 20)
    log.close()
    text = out.decode("utf-8", "replace")
    if pressed is None:
        print(f"[drive.py] FAILED: it exited ({code}) before drawing its first page; it printed:\n{plain(text)[-2000:]}")
        return 1
    after = text[len(out[:pressed].decode("utf-8", "replace")):]
    problems = []
    if code != 0:
        problems.append(f"it exited {code} on q, not 0")
    if "\x1b[?1049l" not in after:
        problems.append("it didn't leave the alternate screen (the terminal wasn't given back)")
    if "\x1b[?2026h" not in text:
        problems.append("no frame was drawn whole (synchronized output)")
    if "stopped on an error" in plain(text):
        problems.append("it stopped on an error")
    if problems:
        print("[drive.py] FAILED: " + "; ".join(problems) + f"\n{plain(after)[-2000:]}")
        return 1
    print(f"[drive.py] quit cleanly on q (exit 0, terminal given back); {len(out)} bytes drawn")
    return 0


def main(argv):
    p = argparse.ArgumentParser(prog="drive.py")
    p.add_argument("mode", choices=["setup", "tui"])
    p.add_argument("--log", required=True)
    p.add_argument("--folder", default="")
    p.add_argument("--timeout", type=float, default=None)
    p.add_argument("--idle", type=float, default=300)
    p.add_argument("--cols", type=int, default=100)
    p.add_argument("--rows", type=int, default=30)
    # the command is everything after "--" (argparse's REMAINDER would take the options after the mode too)
    cut = argv.index("--") if "--" in argv else len(argv)
    o = p.parse_args(argv[:cut])
    o.cmd = argv[cut + 1:]
    if not o.cmd:
        p.error("no command")
    if o.mode == "setup":
        if not o.folder:
            p.error("setup needs --folder")
        o.timeout = o.timeout or 3600
        return setup(o)
    o.timeout = o.timeout or 60
    return tui(o)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
