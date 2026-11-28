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
const setup = (body: string) => drive(["setup", "--log", path.join(dir, "log"), "--folder", "/tmp/ci-folder", "--timeout", "20", "--", "bash", script(body)]);

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-ci-drive-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe("drive.py setup", () => {
  it("answers install.sh's and the setup's questions as a new user saying yes would", () => {
    const r = setup(`
      read -r -p "Install Homebrew now? [y/N] " a; echo "got:$a"
      read -r -p "Do you want to continue? [Y/n] " a; echo "got:$a"
      printf '\nPress \\033[1mRETURN\\033[0m/\\033[1mENTER\\033[0m to continue or any other key to abort:\n'; read -r a; echo "got:[$a]"
      printf '        Where should it go?\\n        [~/Projects/] '; read -r a; echo "got:$a"
      printf '        enter begin · q quit: '; read -r a; echo "got:[$a]"
      printf '        r check again · s go on without them (no timers) · q quit: '; read -r a; echo "got:$a"
      echo "done  (4 of 4 · done)"`);
    expect(r.stdout.match(/got:y\r?\n/g)).toHaveLength(2);
    expect(r.stdout).toContain("got:/tmp/ci-folder");
    expect(r.stdout.match(/got:\[\]/g)).toHaveLength(2);
    expect(r.stdout).toContain("got:s");
    expect(r.stdout).toContain("answers given: 6");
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
