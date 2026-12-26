// T273: install.sh on a Mac, with stand-ins for uname, Homebrew (brew, and curl for its installer), Apple's git and
// bash: what it says, that it asks before each step, and what it runs on a yes. The Linux path still goes straight to
// the setup when node and git are there.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const which = (c: string) => spawnSync("sh", ["-c", `command -v ${c}`], { encoding: "utf8" }).stdout.trim();
const GIT = which("git"), BASH = which("bash");

let dir: string, sys: string, fake: string, brewbin: string, checkout: string, log: string;
const put = (file: string, text: string) => { fs.writeFileSync(file, text); fs.chmodSync(file, 0o755); };

// Homebrew's stand-in: it logs each call; shellenv puts its folder first; install --dry-run lists; install writes a
// stand-in for each formula into its folder (git 2.54.1, a real bash 5, a command that prints its name for the rest)
const BREW = `#!${BASH}
d="$(cd "$(dirname "$0")" && pwd)"
echo "brew $* homebrew-settings=$(env | grep -c '^HOMEBREW_')" >>"$LOG"
case "$1" in
  shellenv) echo "export PATH=\\"$d:\\$PATH\\"" ;;
  install) shift
    if [ "$1" = --dry-run ]; then shift; [ -z "\${NO_DRY_RUN:-}" ] || { echo "Error: invalid option: --dry-run"; exit 1; }; echo "==> Would install $# formulae:"; echo "$*"; exit 0; fi
    # Homebrew's own ask (its default at a terminal, T398): it reads a key from stdin when stdin can give one
    if read -r -n 1 k; then echo "brew read its stdin: [$k]" >>"$LOG"; fi
    for f in "$@"; do
      case "$f" in
        git) printf '#!${BASH}\\n[ "$1" = --version ] && { echo "git version 2.54.1"; exit 0; }\\nexec ${GIT} "$@"\\n' >"$d/git" ;;
        bash) ln -sf ${BASH} "$d/bash"; continue ;;
        *) printf '#!/bin/sh\\necho %s 1.0\\n' "$f" >"$d/$f" ;;
      esac
      chmod +x "$d/$f"
    done ;;
esac
`;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t273-install-"));
  log = `${dir}/log`;
  // the system's tools the script uses, and nothing else (so no flock, pnpm or brew from this machine)
  sys = `${dir}/sys`; fs.mkdirSync(sys);
  for (const t of ["sed", "grep", "dirname", "cat", "mkdir", "node", "env", "chmod", "ln", "sh", "tr", "head"]) fs.symlinkSync(which(t), `${sys}/${t}`);
  // a Mac's own: uname says Darwin, git is Apple's 2.39, bash is 3.2
  fake = `${dir}/fake`; fs.mkdirSync(fake);
  put(`${fake}/uname`, "#!/bin/sh\necho Darwin\n");
  put(`${fake}/git`, `#!${BASH}\n[ "$1" = --version ] && { echo "git version 2.39.5 (Apple Git-154)"; exit 0; }\nexec ${GIT} "$@"\n`);
  put(`${fake}/bash`, `#!${BASH}\n[ "$1" = -c ] && [[ "$2" == *BASH_VERSINFO* ]] && { echo 3; exit 0; }\nexec ${BASH} "$@"\n`);
  brewbin = `${dir}/homebrew/bin`; fs.mkdirSync(brewbin, { recursive: true });
  // a checkout to run from: install.sh hands over to its bin/ringmaster setup
  checkout = `${dir}/ringmaster`; fs.mkdirSync(`${checkout}/bin`, { recursive: true });
  fs.copyFileSync(`${ROOT}/install.sh`, `${checkout}/install.sh`);
  put(`${checkout}/bin/ringmaster`, "#!/bin/sh\necho \"SETUP $*\"\n");
  spawnSync(GIT, ["init", "-q", checkout]);
  fs.mkdirSync(`${dir}/home`);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

/** Runs install.sh with `answer` to every question; `brewOnPath`: Homebrew's folder on PATH from the start. */
function install({ answer = "y", brewOnPath = true, extra = {} as Record<string, string> } = {}) {
  fs.writeFileSync(`${dir}/tty`, `${answer}\n`);
  const r = spawnSync(BASH, [`${checkout}/install.sh`], {
    encoding: "utf8",
    env: {
      PATH: [brewOnPath ? brewbin : "", fake, sys].filter(Boolean).join(":"), HOME: `${dir}/home`, SHELL: "/bin/zsh",
      INSTALL_TTY: `${dir}/tty`, INSTALL_BREW: `${brewbin}/brew`, LOG: log, NO_COLOR: "1", ...extra,
    },
  });
  return { ...r, out: r.stdout + r.stderr, calls: fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : [] };
}

describe("install.sh on a Mac (T273)", () => {
  it("lists what Homebrew would install, asks, and on a yes installs it and hands over to the setup", () => {
    put(`${brewbin}/brew`, BREW);
    const r = install();
    expect(r.status).toBe(0);
    expect(r.out).toContain("git version 2.39.5 (Apple Git-154) is too old");
    expect(r.out).toContain("This Mac's bash is 3.x");
    // the plain command from the guides, the update note once, in the line above it (D-T394)
    expect(r.out).toContain("Homebrew installs them, no sudo; it may update itself first:\n\n    brew install git flock bash pnpm\n");
    expect(r.out.match(/may update itself first/g)).toHaveLength(1);
    // the list comes from a dry run before the question, with none of Homebrew's settings set
    expect(r.calls[1]).toBe("brew install --dry-run git flock bash pnpm homebrew-settings=0");
    expect(r.out).toMatch(/Would install 4 formulae:\n {4}git flock bash pnpm/);
    // and the install is the plain command too
    expect(r.calls[2]).toBe("brew install git flock bash pnpm homebrew-settings=0");
    // with nothing on its stdin: the yes above is the one ask, and Homebrew's own (at a terminal) never sees the
    // install's answers (the three Mac runs that stalled at "Do you want to proceed with the installation? [y/n]", T398)
    expect(r.calls).not.toContainEqual(expect.stringContaining("brew read its stdin"));
    expect(r.out).toContain("git version 2.54.1");
    expect(r.out.trim().split("\n").at(-1)).toBe("SETUP setup");
  });

  it("runs nothing on a no", () => {
    put(`${brewbin}/brew`, BREW);
    const r = install({ answer: "n" });
    expect(r.status).toBe(1);
    expect(r.out).toContain("Run it yourself, then run this again.");
    expect(r.calls.filter((c) => /^brew install (?!--dry-run)/.test(c))).toEqual([]);
    expect(r.out).not.toContain("SETUP");
  });

  it("doesn't offer an install Homebrew can't list first (no --dry-run): it says to run it yourself", () => {
    put(`${brewbin}/brew`, BREW);
    const r = install({ extra: { NO_DRY_RUN: "1" } });
    expect(r.status).toBe(1);
    expect(r.out).toContain("Homebrew can't list what it would install");
    expect(r.out).not.toContain("Run it?");
    expect(r.calls.filter((c) => /^brew install (?!--dry-run)/.test(c))).toEqual([]);
  });

  it("asks nothing on a Mac with everything", () => {
    put(`${brewbin}/brew`, BREW);
    for (const f of ["flock", "pnpm"]) put(`${brewbin}/${f}`, "#!/bin/sh\n");
    put(`${brewbin}/git`, `#!${BASH}\n[ "$1" = --version ] && { echo "git version 2.55.0"; exit 0; }\nexec ${GIT} "$@"\n`);
    fs.symlinkSync(BASH, `${brewbin}/bash`);
    const r = install({ answer: "n" });
    expect(r.status).toBe(0);
    expect(r.out).not.toContain("[y/N]");
    expect(r.calls).toEqual(["brew shellenv homebrew-settings=0"]);
    expect(r.out).toContain("SETUP");
  });

  it("offers Homebrew's own installer first, then its PATH line for new terminals, each after a yes", () => {
    // curl's stand-in hands bash an "installer" that puts the brew stand-in where Homebrew goes
    fs.writeFileSync(`${dir}/brew.src`, BREW);
    put(`${fake}/curl`, `#!/bin/sh\necho "echo installer ran; cat '${dir}/brew.src' >'${brewbin}/brew'; chmod +x '${brewbin}/brew'"\n`);
    const no = install({ answer: "n", brewOnPath: false });
    expect(no.status).toBe(1);
    expect(no.out).toContain('/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"');
    expect(no.out).not.toContain("installer ran");

    const r = install({ brewOnPath: false });
    expect(r.status).toBe(0);
    expect(r.out).toMatch(/Homebrew's own installer[\s\S]*sudo asks for your password.\ninstaller ran/);
    const line = `eval "$(${brewbin}/brew shellenv)"`;
    expect(r.out).toContain(`This line in ${dir}/home/.zprofile puts it there:`);
    expect(fs.readFileSync(`${dir}/home/.zprofile`, "utf8")).toBe(`\n${line}\n`);
    expect(r.calls).toContain("brew install git flock bash pnpm homebrew-settings=0");
    expect(r.out).toContain("SETUP");
    // run again, the line is there already: not offered twice
    expect(install({ brewOnPath: false }).out).not.toContain("This line in");
  });

  it("stops on a system that's neither Linux nor macOS", () => {
    put(`${fake}/uname`, "#!/bin/sh\necho FreeBSD\n");
    const r = install();
    expect(r.status).toBe(1);
    expect(r.out).toContain("Ringmaster runs on Linux and macOS only.");
  });
});

describe("install.sh on Linux", () => {
  it("goes straight to the setup when node and git are there, with no Homebrew", () => {
    put(`${fake}/uname`, "#!/bin/sh\necho Linux\n");
    const r = install();
    expect(r.status).toBe(0);
    expect(r.out).not.toContain("brew");
    expect(r.out).toMatch(/node v\d+.*, git version 2\.39\.5/);
    expect(r.out).toContain("SETUP");
  });
});

describe("install.sh piped into bash, as on ringmasterai.dev (T368)", () => {
  /** `curl … | bash`: the script on stdin, so there is no checkout beside it; git's stand-in logs a clone and makes one */
  function piped(extra: Record<string, string> = {}) {
    put(`${fake}/uname`, "#!/bin/sh\necho Linux\n");
    put(`${fake}/git`, `#!${BASH}\n[ "$1" = --version ] && { echo "git version 2.39.5"; exit 0; }\nif [ "$1" = clone ]; then echo "git $*" >>"$LOG"; mkdir -p "$4/bin"; printf '#!/bin/sh\\necho "SETUP $*"\\n' >"$4/bin/ringmaster"; chmod +x "$4/bin/ringmaster"; exit 0; fi\nexec ${GIT} "$@"\n`);
    for (const t of ["dirname", "mkdir", "chmod", "printf"]) if (!fs.existsSync(`${sys}/${t}`) && which(t)) fs.symlinkSync(which(t), `${sys}/${t}`);
    fs.writeFileSync(`${dir}/tty`, "\n"); // Enter at "What is this computer for?" (T1056): the setup
    const r = spawnSync(BASH, ["-s"], {
      input: fs.readFileSync(`${ROOT}/install.sh`), cwd: `${dir}/home`, encoding: "utf8",
      env: { PATH: [fake, sys].join(":"), HOME: `${dir}/home`, SHELL: "/bin/bash", INSTALL_TTY: `${dir}/tty`, LOG: log, NO_COLOR: "1", RINGMASTER_DIR: `${dir}/home/rm`, ...extra },
    });
    return { ...r, out: r.stdout + r.stderr, calls: fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : [] };
  }

  it("clones the public repo when RINGMASTER_REPO isn't set, then hands over to the setup", () => {
    const r = piped();
    expect(r.out).not.toContain("Set RINGMASTER_REPO");
    expect(r.calls).toEqual([`git clone --quiet https://github.com/iammattq/ringmaster ${dir}/home/rm`]);
    expect(r.out).toContain("SETUP");
    expect(r.status).toBe(0);
  });

  it("clones RINGMASTER_REPO instead when it's set", () => {
    const r = piped({ RINGMASTER_REPO: "https://example.com/fork.git" });
    expect(r.calls).toEqual([`git clone --quiet https://example.com/fork.git ${dir}/home/rm`]);
    expect(r.out).toContain("SETUP");
  });
});
