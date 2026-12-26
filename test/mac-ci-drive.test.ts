// The Mac install check's keyboard player (T279): test/mac-ci/drive.py, against stand-in prompters (bash scripts that
// ask the way install.sh and the setup's plain mode do, reading the terminal drive.py gives them). The real install
// runs in CI (.github/workflows/mac-install.yml) and in a container (test/mac-ci/linux-container.sh); this checks the
// answers it gives and when it calls a run failed.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const DRIVE = path.resolve(__dirname, "mac-ci/drive.py");
let dir: string;
const script = (body: string) => { const f = path.join(dir, `s${fs.readdirSync(dir).length}.sh`); fs.writeFileSync(f, "set -u\n" + body); return f; };
const drive = (args: string[]) => spawnSync("python3", [DRIVE, ...args], { encoding: "utf8", timeout: 30_000 });
const setup = (body: string, idle = "300") => drive(["setup", "--log", path.join(dir, "log"), "--folder", "/tmp/ci-folder", "--timeout", "20", "--idle", idle, "--", "bash", script(body)]);

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-ci-drive-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe("drive.py setup", () => {
  it("answers install.sh's and the setup's questions as a new user saying yes would", () => {
    const r = setup(`
      read -r -p "Install Homebrew now? [y/N] " a; echo "got:$a"
      read -r -p "Do you want to continue? [Y/n] " a; echo "got:$a"
      printf '\nPress \\033[1mRETURN\\033[0m/\\033[1mENTER\\033[0m to continue or any other key to abort:\n'; read -r a; echo "got:[$a]"
      printf '        Where should it go?\\n        [~/Projects/] '; read -r a; echo "got:$a"
      printf '        Name this computer.\\n        [mac] '; read -r a; echo "got:[$a]"
      printf '        enter begin · q quit: '; read -r a; echo "got:[$a]"
      printf '        r check again · s go on without them (no timers) · q quit: '; read -r a; echo "got:$a"
      echo "done  (4 of 4 · done)"`);
    expect(r.stdout.match(/got:y\r?\n/g)).toHaveLength(2);
    expect(r.stdout).toContain("got:/tmp/ci-folder");
    expect(r.stdout.match(/got:\[\]/g)).toHaveLength(3);
    expect(r.stdout).toContain("got:s");
    expect(r.stdout).toContain("answers given: 7");
    expect(r.status).toBe(0);
    expect(fs.readFileSync(path.join(dir, "log"), "utf8")).toContain("4 of 4 · done");
  });

  it("fails on a question it can't say yes to, and answers it q", () => {
    const r = setup(`printf '        r check again · q quit: '; read -r a; echo "got:$a"; exit 1`);
    expect(r.stdout).toContain("FAILED: the setup can't go on: r check again · q quit");
    expect(r.stdout).toContain("got:q");
    expect(r.status).toBe(1);
  });

  it("fails on a password prompt", () => {
    const r = setup(`read -r -p "[sudo] password for newuser: " a; exit 1`);
    expect(r.stdout).toContain("FAILED: asked for a password");
    expect(r.status).toBe(1);
  });

  it("answers where members run with a, the first choice (hidden, in tmux: T393)", () => {
    const r = setup(`
      printf '        a hidden · b Ghostty windows · q quit: '; read -r a; echo "got:$a"
      echo "done  (4 of 4 · done)"`);
    expect(r.stdout).toContain("got:a");
    expect(r.stdout).toContain("answered a to: a hidden · b Ghostty windows · q quit");
    expect(r.status).toBe(0);
  });

  // T398: the three Mac runs of v0.28.0 (46295027135, 46331648824, 46418300292) sat 20 minutes at Homebrew's own ask,
  // after install.sh's yes; their last lines, as Homebrew printed them (it reads one key, on a line of its own)
  it("fails at once on Homebrew's own [y/n] ask, as the Mac runs recorded it", () => {
    const t = Date.now();
    const r = setup(`
      printf 'Run it? [y/N] '; read -r a
      printf 'Warning: \x60$HOMEBREW_NO_INSTALLED_DEPENDENTS_CHECK\x60 is set: not checking for outdated\ndependents or dependents with broken linkage!\n'
      printf '==> Would install 5 formulae:\nnode   26.13.1_4  (21.3MB)\n==> Do you want to proceed with the installation? [y/n]\n'
      read -r -n 1 k; echo "got:[$k]"; read -r -n 1 k; exit 1`, "60");
    expect(r.stdout).toContain("FAILED: asked a question the install shouldn't ask: ==> Do you want to proceed with the installation? [y/n]");
    expect(r.status).toBe(1);
    expect(Date.now() - t).toBeLessThan(15_000);
  });

  it("fails a stall after --idle seconds, naming the setup's page it stalled on and its last line", () => {
    const r = setup(`
      printf '\nmembers  (2 of 4 · members)\n  ok    node      v22\n  ..    tmux\n'; read -r -t 30 a; exit 1`, "1");
    expect(r.stdout).toContain("FAILED: no output for 1 s, on the setup's page members (2 of 4 · members), at: ..    tmux");
    expect(r.status).toBe(1);
    const early = setup(`printf 'Ringmaster needs node\n\n'; read -r -t 30 a; exit 1`, "1");
    expect(early.stdout).toContain("FAILED: no output for 1 s, on install.sh, before the setup, at: Ringmaster needs node");
  });

  it("fails when the command fails, or ends without the setup's last line", () => {
    expect(setup(`echo "Ringmaster is set up."; exit 3`).stdout).toContain("FAILED: the command exited 3");
    const r = setup(`echo "done, nearly"`);
    expect(r.stdout).toContain("never reached its done page");
    expect(r.status).toBe(1);
  });
});

describe("drive.py tui", () => {
  // a stand-in screen: the alternate screen and a frame, the size it was given, then q leaves it
  const screen = (onQ: string) => script(`
    stty raw -echo
    printf '\\033[?1049h\\033[?2026h%s enter begin · q quit\\033[?2026l' "$(stty size </dev/tty)"
    k=$(dd bs=1 count=1 2>/dev/null)
    [ "$k" = q ] && { ${onQ}; }
    exit 9`);
  const tui = (f: string) => drive(["tui", "--log", path.join(dir, "log"), "--cols", "100", "--rows", "30", "--timeout", "10", "--", "bash", f]);

  it("presses q on the first page and passes a clean quit, at the size it set", () => {
    const r = tui(screen(`printf '\\033[?1049l'; exit 0`));
    expect(r.stdout).toContain("quit cleanly on q");
    expect(r.status).toBe(0);
    expect(fs.readFileSync(path.join(dir, "log"), "utf8")).toContain("30 100");
  });

  it("fails a quit that keeps the alternate screen or exits non-zero", () => {
    const r = tui(screen(`exit 1`));
    expect(r.stdout).toContain("it exited 1 on q");
    expect(r.stdout).toContain("didn't leave the alternate screen");
    expect(r.status).toBe(1);
  });

  it("fails when no first page comes", () => {
    const r = drive(["tui", "--log", path.join(dir, "log"), "--timeout", "1", "--", "bash", script(`echo "Error: no node"; exit 1`)]);
    expect(r.stdout).toContain("before drawing its first page");
    expect(r.status).toBe(1);
  });
});

describe("check.sh", () => {
  it("knows the board's page by the title board/index.html has (T398: T301 renamed it, and the check failed a working board)", () => {
    // reads: test/mac-ci/check.sh
    const mark = /^board_mark='([^']+)'$/m.exec(fs.readFileSync(path.resolve(__dirname, "mac-ci/check.sh"), "utf8"))?.[1];
    expect(mark).toBeTruthy();
    expect(fs.readFileSync(path.resolve(__dirname, "../board/index.html"), "utf8")).toContain(mark);
  });
});
