// T1056: install.sh adds a Linux computer to a Ringmaster on another one. Everything it would change is a stand-in: the
// package managers, sudo, systemctl, Tailscale, the other computer's board (curl) and join.sh itself, each logging what
// it was asked. The system is a folder of its own (INSTALL_ROOT), and the answers are typed into a pipe, one a question:
// a question nobody expected waits for ever, and the test's time limit ends it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { joinLine, publicCommits } from "../core/join/line.mjs";
import { JOINS } from "../core/join/ask.mjs";
import { joinPage } from "../core/join/page.mjs";

const ROOT = path.resolve(__dirname, "..");
const SCRIPT = fs.readFileSync(`${ROOT}/install.sh`, "utf8");
const which = (c: string) => spawnSync("sh", ["-c", `command -v ${c}`], { encoding: "utf8" }).stdout.trim();
const BASH = which("bash"), NODE = process.execPath;
const TOOLS = ["sed", "grep", "dirname", "basename", "cat", "mkdir", "env", "chmod", "ln", "sh", "tr", "head", "rm", "mktemp", "readlink", "awk", "sha256sum", "id", "cp", "ls", "sleep", "bash", "mkfifo", "cut", "sort", "wc"];

let dir: string, bin: string, home: string, log: string;
const put = (file: string, text: string, mode = 0o755) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); fs.chmodSync(file, mode); };
const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : []);

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t1056-")));
  bin = `${dir}/root/usr/bin`; home = `${dir}/home`; log = `${dir}/log`;
  fs.mkdirSync(bin, { recursive: true }); fs.mkdirSync(home);
  for (const t of TOOLS) fs.symlinkSync(which(t), `${bin}/${t}`);
  put(`${bin}/uname`, `#!/bin/sh\n[ "$1" = -r ] && { echo 6.0.0-old; exit; }\necho "\${SYSTEM:-Linux}"\n`);
  put(`${bin}/node`, `#!/bin/sh\nexec ${NODE} "$@"\n`);
  put(`${bin}/git`, `#!${BASH}\n[ "$1" = --version ] && { echo "git version 2.55.0"; exit 0; }\necho "git $*" >>"$LOG"\n[ "$1" = clone ] && { mkdir -p "$4/bin"; printf '#!/bin/sh\\necho "SETUP $*"\\n' >"$4/bin/ringmaster"; chmod +x "$4/bin/ringmaster"; }\nexit 0\n`);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

/** `curl … | bash -s -- <args>`, with `answers` typed one after the other; `null`: no terminal at all. */
function run(answers: string[] | null, { args = [] as string[], env = {} as Record<string, string>, script = SCRIPT } = {}) {
  const tty = `${dir}/tty`; fs.rmSync(tty, { force: true });
  const typed = answers ? `mkfifo '${tty}'; exec 3<>'${tty}'; printf '%s\\n' "$ANSWERS" >&3;` : "";
  const r = spawnSync(BASH, ["-c", `${typed}exec bash -s -- "$@"`, "bash", ...args], {
    input: script, cwd: home, encoding: "utf8", timeout: 20_000,
    env: { PATH: bin, HOME: home, SHELL: "/bin/bash", INSTALL_TTY: tty, INSTALL_ROOT: `${dir}/root`, LOG: log, NO_COLOR: "1", DIR: dir, ANSWERS: (answers ?? []).join("\n"), ...env },
  });
  return { status: r.status, out: r.stdout + r.stderr, calls: calls(), late: r.signal };
}

describe("what this computer is for", () => {
  it("is asked before the clone and the setup, which Enter and 1 go on with as ever", () => {
    for (const answer of ["", "1"]) {
      fs.rmSync(log, { force: true }); fs.rmSync(`${home}/Projects`, { recursive: true, force: true });
      const r = run([answer]);
      expect(r.out).toMatch(/1 {2}Set up Ringmaster here\n {2}2 {2}Add this computer to my Ringmaster/);
      expect(r.out.indexOf("What is this computer for?")).toBeLessThan(r.out.indexOf("Cloning Ringmaster"));
      expect([r.calls, r.out.trim().split("\n").at(-1), r.status]).toEqual([[`git clone --quiet https://github.com/iammattq/ringmaster ${home}/Projects/ringmaster`], "SETUP setup", 0]);
    }
  });

  it("is asked again after another answer, and nothing happens without one", () => {
    const again = run(["y", "1"]);
    expect(again.out).toContain("Type 1 or 2.");
    expect(again.out).toContain("SETUP setup");
    fs.rmSync(log); fs.rmSync(`${home}/Projects`, { recursive: true });
    const never = run(["y", "yes", "3"]);
    expect([never.status, never.calls]).toEqual([1, []]);
    expect(never.out).toContain("Nothing on this computer has changed.");
  });

  it("isn't asked where Ringmaster already is, on a Mac, or with nobody to answer", () => {
    const quiet = (r: ReturnType<typeof run>) => { expect(r.late).toBeNull(); expect(r.out).not.toContain("What is this computer for?"); };
    const none = run(null); // no terminal: the setup, as before
    quiet(none); expect(none.out).toContain("SETUP setup");
    quiet(run([])); // the clone the last one made
    fs.rmSync(`${home}/Projects`, { recursive: true });
    fs.mkdirSync(`${home}/.local/share/ringmaster/current`, { recursive: true });
    const installed = run([]); quiet(installed); expect(installed.out).toContain("SETUP setup");
    fs.rmSync(`${home}/.local`, { recursive: true });
    quiet(run(["n"], { env: { SYSTEM: "Darwin", INSTALL_BREW: `${dir}/none` } }));
  });
});

describe("--add", () => {
  it("skips the question", () => {
    const r = run(["n"], { args: ["--add"] });
    expect(r.out).not.toContain("What is this computer for?");
    expect(r.out).not.toContain("SETUP");
  });
  it("stops on a Mac, with nobody to answer, and with more behind it, having done nothing", () => {
    for (const [r, why] of [
      [run([], { args: ["--add"], env: { SYSTEM: "Darwin" } }), "An added Mac gets no jobs yet"],
      [run(null, { args: ["--add"] }), "run this in a terminal"],
      [run([], { args: ["--add", "x"] }), "takes nothing after it"],
    ] as const) { expect([r.status, r.calls]).toEqual([1, []]); expect(r.out).toContain(why); }
  });
});

// --- the programs, for every user ---

type System = "arch" | "ubuntu" | "debian" | "fedora" | "centos";
const LIKE: Record<System, string> = { arch: "", ubuntu: "debian", debian: "", fedora: "", centos: "rhel fedora" };
const NEEDS = ["sshd", "nft", "ip", "useradd", "setpriv"];
const has = (...names: string[]) => names.forEach(n => put(`${bin}/${n}`, "#!/bin/sh\nexit 0\n"));
const drop = (...names: string[]) => names.forEach(n => fs.rmSync(`${bin}/${n}`, { force: true }));
const say = (file: string, text: string) => fs.writeFileSync(`${dir}/${file}`, text);
const node = (at: string, version: string) => put(at, `#!/bin/sh\n[ "$1" = --version ] && { echo v${version}.0.0; exit; }\n[ "$1" = -p ] && { echo ${version}; exit; }\nexec ${NODE} "$@"\n`);
const pnpm = (at: string, version: string) => put(at, `#!/bin/sh\necho ${version}\n`);

/** A `system` whose package manager, sudo, systemctl, npm and curl only log and make stand-in programs. It starts with
 *  everything there and Tailscale signed in; `bare` starts with none of it, git and curl too. */
function computer(system: System, { bare = false } = {}) {
  const root = `${dir}/root`;
  put(`${root}/etc/os-release`, `ID=${system}\nID_LIKE="${LIKE[system]}"\n`, 0o644);
  fs.mkdirSync(`${root}/run/systemd/system`, { recursive: true });
  fs.mkdirSync(`${root}/etc/systemd/system`, { recursive: true });
  if (!fs.existsSync(`${dir}/units`)) fs.symlinkSync(`${root}/etc/systemd/system`, `${dir}/units`);
  // <package>…: what each brings, as the real one does. An SSH server nobody masked is on after apt or dnf
  put(`${dir}/get`, `#!${BASH}
[ ! -e "$DIR/broken" ] || exit 1
prog() { printf '#!/bin/sh\\n%s\\n' "$2" >"$1"; chmod +x "$1"; }
b="$DIR/root/usr/bin"
for p in "$@"; do case "$p" in
  nodejs) rm -f "$b/node"; cp "$DIR/new-node" "$b/node"; [ ! -e "$DIR/nodesource" ] || cp "$DIR/new-npm" "$b/npm" ;; # NodeSource's has npm in it
  npm) cp "$DIR/new-npm" "$b/npm" ;;
  pnpm) prog "$b/pnpm" 'echo 10.33.0' ;;
  openssh|openssh-server) prog "$b/sshd" 'exit 0'; [ "$p" = openssh ] && continue
    # stopped where dpkg has unpacked it and not configured it, which is what turns it on
    [ ! -e "$DIR/half" ] || { echo "install ok unpacked" >"$DIR/dpkg"; exit 1; }
    echo "install ok installed" >"$DIR/dpkg"; [ -L "$DIR/units/ssh.service" ] || [ -L "$DIR/units/sshd.service" ] || echo on >"$DIR/ssh" ;;
  nftables) prog "$b/nft" 'exit 0' ;; iproute|iproute2) prog "$b/ip" 'exit 0' ;;
  passwd|shadow|shadow-utils) prog "$b/useradd" 'exit 0' ;; util-linux) prog "$b/setpriv" 'exit 0' ;;
  git) prog "$b/git" 'echo git version 2.55.0' ;; curl) cp "$DIR/new-curl" "$b/curl" ;;
  tailscale) cp "$DIR/new-tailscale" "$b/tailscale"; echo 1.106.6 >"$DIR/ts-version"; [ "$FROM" != installer ] || [ -e "$DIR/ts" ] || echo NeedsLogin >"$DIR/ts" ;;
  *) echo "no package $p"; exit 1 ;;
esac; done
`);
  node(`${dir}/new-node`, "22");
  put(`${dir}/new-npm`, `#!${BASH}\necho "in $PWD" >>"$LOG"\nmkdir -p "$DIR/root/usr/local/bin"; v="\${@: -1}"; printf '#!/bin/sh\\necho %s\\n' "\${v#pnpm@}.1.0" >"$DIR/root/usr/local/bin/pnpm"; chmod +x "$DIR/root/usr/local/bin/pnpm"\n`);
  // no curl may find the person's own settings, the ones inside the two scripts either: only an empty file
  put(`${dir}/curlrc`, `#!${BASH}\n[ -f "$CURL_HOME/.curlrc" ] && [ ! -s "$CURL_HOME/.curlrc" ] || echo "THEIR CURLRC" >>"$LOG"\n`);
  put(`${dir}/new-curl`, `#!${BASH}
"$DIR/curlrc"
[ ! -e "$DIR/offline" ] || exit 22
case "$*" in
  *tailscale.com/install.sh) echo '"$DIR/curlrc"; echo "tailscale installer" >>"$LOG"; FROM=installer "$DIR/get" tailscale' ;;
  *deb.nodesource.com/setup_22.x) echo '"$DIR/curlrc"; echo "nodesource setup" >>"$LOG"; : >"$DIR/nodesource"' ;;
  *) echo "curl $*" >>"$LOG"; exit 6 ;;
esac
`);
  put(`${dir}/new-tailscale`, `#!${BASH}
case "$1" in
  version) cat "$DIR/ts-version" ;;
  up) echo "To authenticate, visit: https://login.tailscale.com/a/made-up"; echo "\${AFTER_UP:-Running}" >"$DIR/ts" ;;
  status) [ ! -e "$DIR/net" ] || { cat "$DIR/net"; exit; }; [ -e "$DIR/ts" ] || exit 1; printf '{"BackendState": "%s"}\\n' "$(cat "$DIR/ts")" ;;
esac
`);
  put(`${bin}/sudo`, `#!${BASH}\necho "sudo $*" >>"$LOG"\n[ "$1" = -E ] || [ "$1" = -H ] && shift\nexec "$@"\n`);
  put(`${bin}/systemctl`, `#!${BASH}
case "$1 $2" in
  "mask "*) shift; for u in "$@"; do ln -sf /dev/null "$DIR/units/$u"; done ;; "unmask "*) shift; for u in "$@"; do rm -f "$DIR/units/$u"; done ;;
  "disable "*) [ ! -e "$DIR/stays-on" ] || exit 1; [ ! -e "$DIR/not-once" ] || { rm "$DIR/not-once"; exit 1; }; echo off >"$DIR/ssh" ;;
  "is-enabled "*) [ -e "$DIR/stays-on" ] || { [ ! -L "$DIR/units/$3" ] && [ -e "$DIR/ssh" ] && [ "$(cat "$DIR/ssh")" = on ]; } ;; "enable --now") echo NeedsLogin >"$DIR/ts" ;;
esac
`);
  put(`${bin}/pacman`, `#!${BASH}\nshift 2; exec "$DIR/get" "$@"\n`);
  put(`${bin}/dnf`, `#!${BASH}\nshift; exec "$DIR/get" "$@"\n`);
  put(`${bin}/apt-get`, `#!${BASH}\n[ "$1" != update ] || rm -f "$DIR/no-lists"\n[ "$1" = install ] || exit 0\nshift; for p in "$@"; do [ "$p" != pnpm ] || exit 1; done; exec "$DIR/get" "$@"\n`);
  put(`${bin}/apt-cache`, `#!${BASH}\n[ ! -e "$DIR/no-lists" ] || exit 0\nw=Installationskandidat; [ "$LC_ALL" != C ] || w=Candidate # a computer in German\n[ ! -e "$DIR/nodesource" ] || { echo "  $w: 22.24.0-1nodesource1"; exit; }\necho "  $w: \${APT_NODE:-22}.1.0"\n`);
  put(`${bin}/dpkg-query`, `#!/bin/sh\n[ "$3" = openssh-server ] && [ -e "$DIR/dpkg" ] && cat "$DIR/dpkg"\n`);
  if (bare) { drop("node", "git"); return; }
  has(...NEEDS); node(`${bin}/node`, "22");
  fs.copyFileSync(`${dir}/new-npm`, `${bin}/npm`); fs.copyFileSync(`${dir}/new-curl`, `${bin}/curl`); fs.copyFileSync(`${dir}/new-tailscale`, `${bin}/tailscale`);
  for (const f of ["npm", "curl", "tailscale"]) fs.chmodSync(`${bin}/${f}`, 0o755);
  pnpm(`${bin}/pnpm`, "11.2.0"); say("ts-version", "1.96.0\n"); say("ts", "Running");
}
const add = (answers: string[], env: Record<string, string> = {}) => run(answers, { args: ["--add"], env });
const READY = "✓ This computer has what it needs";
const NPM = "sudo -H npm install -g --ignore-scripts --registry=https://registry.npmjs.org/ --prefix=/usr/local pnpm@12";
const ssh = () => (["ssh", "sshd"].some(u => fs.lstatSync(`${dir}/units/${u}.service`, { throwIfNoEntry: false })) ? "masked" : fs.existsSync(`${dir}/ssh`) ? fs.readFileSync(`${dir}/ssh`, "utf8").trim() : "");
const kept = () => `${home}/.local/state/ringmaster/ssh-masked`;
const Y = (n: number) => Array(n).fill("y") as string[];

describe("the programs a computer needs", () => {
  it("are left alone when they're all there, whatever the system, an SSH server that is on too", () => {
    for (const s of ["arch", "ubuntu", "debian", "fedora", "centos"] as const) {
      computer(s); say("ssh", "on");
      const r = add([]);
      expect([s, r.late, r.calls, ssh()]).toEqual([s, null, [], "on"]);
      expect(r.out).toContain(READY);
    }
  });

  it("go in on a bare Arch with pacman, one yes for each step", () => {
    computer("arch", { bare: true });
    const r = add(Y(3));
    expect(r.out).toContain(READY);
    expect(r.calls).toEqual([
      "sudo pacman -Syu --needed nodejs npm git curl openssh nftables iproute2 shadow util-linux pnpm tailscale",
      "sudo systemctl enable --now tailscaled", "sudo tailscale up",
    ]);
    expect(r.out).toContain("brings the whole system up to date");
    expect(r.out).toContain("needs Node, Git, curl, an SSH server, nftables, iproute2, useradd, setpriv, pnpm and Tailscale, for every user of it");
    expect(ssh()).toBe("");
  });

  it("go in on a bare Ubuntu whose Node is 18, with NodeSource's, npm's registry and Tailscale's installer", () => {
    computer("ubuntu", { bare: true });
    const r = add(Y(4), { APT_NODE: "18" });
    expect(r.out).toContain(READY);
    expect(r.calls).toEqual([
      "sudo systemctl mask ssh.service ssh.socket",
      "sudo apt-get update", "sudo apt-get install git curl openssh-server nftables iproute2 passwd util-linux",
      "sudo -E bash -", "nodesource setup", "sudo apt-get install nodejs",
      "sudo systemctl unmask ssh.service ssh.socket", "sudo systemctl disable ssh.service ssh.socket",
      NPM, "in /", "tailscale installer", "sudo tailscale up",
    ]);
    expect(ssh()).toBe("off");
    // every command that runs was on the screen first
    for (const shown of [NPM, "curl -fsSL https://tailscale.com/install.sh | sh", "sudo systemctl mask ssh.service ssh.socket", "curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install nodejs"]) expect(r.out).toContain(`    ${shown}\n`);
    expect(r.out).toMatch(/Ubuntu has no package for it, so it comes from npm's registry .* npm doesn't ask again/);
  });

  it("wait for apt's lists where it never fetched them, so an old Node of the distro's isn't put in", () => {
    computer("ubuntu", { bare: true }); say("no-lists", "");
    const no = add(["n"], { APT_NODE: "18" });
    expect(no.out).toContain("apt hasn't fetched its package list yet, and Ringmaster needs it to choose the right Node. This fetches it and installs nothing:\n");
    expect(no.calls).toEqual([]);
    const r = add(Y(5), { APT_NODE: "18" });
    expect(r.out).toContain(READY);
    expect(r.calls.slice(0, 2)).toEqual(["sudo apt-get update", "sudo systemctl mask ssh.service ssh.socket"]);
    expect(r.calls).toContain("nodesource setup");
    expect(r.calls.join("\n")).not.toContain("nodejs npm");
  });

  it("go on with NodeSource's Node where a run before added its source and stopped, without the distro's npm it conflicts with", () => {
    computer("ubuntu"); drop("node", "npm"); say("nodesource", "");
    const r = add(["y"]);
    expect(r.out).toContain("NodeSource is already one of this computer's package sources");
    expect(r.out).toContain(READY);
    expect(r.calls).toEqual(["sudo apt-get install nodejs"]);
    // the distro's npm is there: it goes first
    fs.rmSync(log); drop("node"); put(`${bin}/dpkg-query`, '#!/bin/sh\n[ "$3" != npm ] || echo "install ok installed"\n');
    expect(add(["y"]).calls).toEqual(["sudo apt-get remove npm", "sudo apt-get install nodejs"]);
  });

  it("stop when a script couldn't be downloaded, and don't take it for one that ran", () => {
    computer("ubuntu"); drop("node", "npm"); say("offline", "");
    const r = add(["y"], { APT_NODE: "18" });
    expect([r.status, r.calls]).toEqual([1, ["sudo -E bash -"]]);
    expect(r.out).toContain("That didn't finish.");
  });

  it("count the distro's Node as too old in today's setup too, whatever language apt speaks", () => {
    computer("ubuntu"); drop("node", "npm");
    const r = run(["1", "n"], { env: { APT_NODE: "18" } });
    expect(r.out).toContain("This distro's own node is 18, and Ringmaster needs 20 or newer");
    expect(r.out).toContain("and may ask first.");
    expect(r.calls.join()).not.toContain("sudo");
  });

  it("go in on a bare Debian and a bare Fedora, whose own Node is new enough", () => {
    computer("debian", { bare: true });
    const deb = add(Y(4));
    expect(deb.out).toContain(READY);
    expect(deb.calls.slice(1, 3)).toEqual(["sudo apt-get update", "sudo apt-get install nodejs npm git curl openssh-server nftables iproute2 passwd util-linux"]);
    expect(ssh()).toBe("off");
    fs.rmSync(log); fs.rmSync(`${dir}/ts`); fs.rmSync(`${dir}/ssh`); drop(...NEEDS, "curl", "npm", "tailscale"); fs.rmSync(`${dir}/root/usr/local`, { recursive: true });
    computer("fedora", { bare: true });
    const fed = add(Y(3));
    expect(fed.out).toContain(READY);
    expect(fed.calls).toEqual([
      "sudo systemctl mask sshd.service sshd.socket", "sudo dnf install nodejs npm git curl openssh-server nftables iproute shadow-utils util-linux pnpm",
      "sudo systemctl unmask sshd.service sshd.socket", "sudo systemctl disable sshd.service sshd.socket", "tailscale installer", "sudo tailscale up",
    ]);
    expect(ssh()).toBe("off");
  });

  it("change nothing after a no, and a second run goes on from where the first stopped", () => {
    computer("ubuntu", { bare: true });
    const no = add(["n"]);
    expect([no.status, no.calls]).toEqual([1, []]);
    expect(no.out).toContain("Run them yourself. Then run this again");
    const some = add(["y", "n"]); // the packages, then not pnpm
    expect([some.status, some.calls.at(-1)]).toEqual([1, "sudo systemctl disable ssh.service ssh.socket"]);
    fs.rmSync(log);
    const rest = add(Y(3));
    expect(rest.out).toContain(READY);
    expect(rest.calls).toEqual([NPM, "in /", "tailscale installer", "sudo tailscale up"]);
    fs.rmSync(log);
    const again = add([]);
    expect([again.out.includes(READY), again.calls]).toEqual([true, []]);
  });

  it("take the mask off SSH and leave it off when something after its install fails", () => {
    computer("ubuntu"); drop("sshd", "node", "npm"); say("offline", "");
    const r = add(["y"], { APT_NODE: "18" });
    expect([r.status, ssh(), fs.existsSync(kept())]).toEqual([1, "off", false]);
    expect(r.out).toContain("That didn't finish");
    expect(r.calls.at(-1)).toBe("sudo systemctl disable ssh.socket");
    expect(r.out).not.toMatch(/Couldn't|stays masked/);
    drop("sshd"); say("stays-on", "");
    expect(add(["y"], { APT_NODE: "18" }).out).toContain("To turn it off: sudo systemctl disable ssh.service\n");
  });

  it("keep SSH masked while its install is half done, say so, and take the mask off in the next run", () => {
    computer("ubuntu"); drop("sshd"); say("half", "");
    const stopped = () => {
      const r = add(["y"]);
      expect([r.status, ssh(), fs.existsSync(kept())]).toEqual([1, "masked", true]);
      expect(r.out).toContain("This computer's SSH server isn't fully installed, so its service stays masked: nothing can start it");
      expect(r.out).toContain("To take it off yourself: sudo systemctl unmask ssh.service ssh.socket\n");
      expect(r.calls.at(-1)).toBe("sudo apt-get install openssh-server");
    };
    stopped(); stopped(); // sshd is there by now, and still counts as missing
    fs.rmSync(`${dir}/half`); fs.rmSync(log);
    const r = add(["y"]);
    expect(r.out).toContain("This computer needs an SSH server");
    expect(r.out).toContain(READY);
    expect(r.calls).toEqual(["sudo systemctl mask ssh.service ssh.socket", "sudo apt-get update", "sudo apt-get install openssh-server", "sudo systemctl unmask ssh.service ssh.socket", "sudo systemctl disable ssh.service ssh.socket"]);
    expect([ssh(), fs.existsSync(kept())]).toEqual(["off", false]);
  });

  /** A run that stopped with SSH unpacked and masked, whose install the person then finished themselves. */
  const finishedByHand = () => {
    computer("ubuntu"); drop("sshd"); say("half", ""); add(["y"]);
    fs.rmSync(`${dir}/half`);
    spawnSync(`${dir}/get`, ["openssh-server"], { env: { PATH: bin, DIR: dir } }); // dpkg --configure -a
    expect([ssh(), fs.existsSync(kept())]).toEqual(["masked", true]);
    fs.rmSync(log);
  };
  const masked = (unit: string) => !!fs.lstatSync(`${dir}/units/${unit}`, { throwIfNoEntry: false });
  const mask = (...units: string[]) => units.forEach(u => fs.symlinkSync("/dev/null", `${dir}/units/${u}`));

  it("leave SSH as it is when the person turned it on again after a stopped run, with one of the two masks still there", () => {
    finishedByHand();
    fs.rmSync(`${dir}/units/ssh.service`); say("ssh", "on"); // systemctl unmask ssh.service, and enable
    const r = add([]);
    expect([r.calls, r.out.includes(READY), ssh(), masked("ssh.socket"), fs.existsSync(kept())]).toEqual([[], true, "on", true, false]);
    put(kept(), "", 0o644); drop("nft"); // and with another program missing
    const more = add(["y"]);
    expect(more.calls).toEqual(["sudo apt-get update", "sudo apt-get install nftables"]);
    expect([more.out.includes("systemctl"), ssh(), fs.existsSync(kept())]).toEqual([false, "on", false]);
  });

  it("leave a mask the person made before SSH was installed, or before an update of it that stopped halfway", () => {
    computer("ubuntu"); drop("sshd"); mask("ssh.service", "ssh.socket");
    const one = ["sudo apt-get update", "sudo apt-get install openssh-server"], r = add(["y"]);
    expect([r.calls, r.out.includes(READY), ssh(), masked("ssh.socket"), fs.existsSync(kept())]).toEqual([one, true, "masked", true, false]);
    say("dpkg", "install ok half-configured\n"); fs.rmSync(log);
    expect([add(["y"]).calls, ssh(), masked("ssh.socket")]).toEqual([one, "masked", true]);
    fs.rmSync(log); computer("fedora"); drop("sshd"); mask("sshd.service");
    expect([add(["y"]).calls, masked("sshd.service")]).toEqual([["sudo dnf install openssh-server"], true]);
  });

  it("leave a mask the person made on ssh.socket alone, in the run after a stopped one too, and keep the new SSH off", () => {
    computer("ubuntu"); drop("sshd"); mask("ssh.socket"); say("half", "");
    expect([add(["y"]).status, ssh()]).toEqual([1, "masked"]);
    fs.rmSync(`${dir}/half`); fs.rmSync(log);
    expect(add(["y"]).calls).toEqual(["sudo systemctl mask ssh.service", "sudo apt-get update", "sudo apt-get install openssh-server", "sudo systemctl unmask ssh.service", "sudo systemctl disable ssh.service"]);
    expect([ssh(), masked("ssh.socket"), fs.existsSync(kept())]).toEqual(["off", true, false]);
  });

  it("turn SSH off all the same when the last step takes the mask off and then fails", () => {
    finishedByHand(); say("ssh", "on"); say("not-once", ""); // on, but for the mask
    const r = add(["y"]);
    expect([r.status, ssh(), fs.existsSync(kept())]).toEqual([1, "off", false]);
    expect(r.calls.slice(-2)).toEqual(["sudo systemctl disable ssh.service", "sudo systemctl disable ssh.socket"]);
  });

  it("unmask SSH in the next run on Fedora too, after one that was killed", () => {
    computer("fedora"); mask("sshd.service", "sshd.socket"); put(kept(), "sshd.service sshd.socket\n", 0o644);
    expect(add(["y"]).calls).toEqual(["sudo systemctl unmask sshd.service sshd.socket", "sudo systemctl disable sshd.service sshd.socket"]);
    expect([ssh(), fs.existsSync(kept())]).toEqual(["off", false]);
  });

  it("take off the mask that a stopped run kept when the install was finished another way, and leave SSH off", () => {
    finishedByHand();
    expect(add(["n"]).calls).toEqual([]);
    const r = add(["y"]);
    expect(r.out).toContain("The last run stopped with this computer's own SSH masked");
    expect(r.calls).toEqual(["sudo systemctl unmask ssh.service ssh.socket", "sudo systemctl disable ssh.service ssh.socket"]);
    expect([r.out.includes(READY), ssh(), fs.existsSync(kept())]).toEqual([true, "off", false]);
  });

  it("don't touch a mask that isn't this installer's, or an SSH server that was already on", () => {
    computer("ubuntu"); fs.symlinkSync("/dev/null", `${dir}/units/ssh.service`); // the person's own mask
    expect([add([]).calls, ssh()]).toEqual([[], "masked"]);
    fs.rmSync(`${dir}/units/ssh.service`); put(kept(), "", 0o644); say("ssh", "on"); // they took ours off
    expect([add([]).calls, ssh(), fs.existsSync(kept())]).toEqual([[], "on", false]);
    say("dpkg", "install ok half-configured\n"); say("stays-on", ""); // an update of theirs that stopped halfway
    expect([add(["y"]).calls, ssh()]).toEqual([["sudo apt-get update", "sudo apt-get install openssh-server"], "on"]);
  });

  it("don't count from somebody's home: nvm's node, and a pnpm of their own", () => {
    computer("arch"); drop("node", "pnpm");
    node(`${home}/.nvm/bin/node`, "24"); pnpm(`${home}/.local/bin/pnpm`, "12.0.0");
    fs.symlinkSync(`${home}/.nvm/bin/node`, `${bin}/node`); // as `sudo ln -s` leaves it: only this person can follow it
    const r = add(["y"], { PATH: `${home}/.nvm/bin:${home}/.local/bin:${bin}` });
    expect(r.calls).toEqual(["sudo pacman -Syu --needed nodejs npm pnpm"]);
    expect(r.out).toContain(READY);
  });

  it("are updated when too old: Node 18, pnpm 9 and Tailscale 1.94", () => {
    computer("debian"); node(`${bin}/node`, "18"); pnpm(`${bin}/pnpm`, "9.15.0"); say("ts-version", "1.94.2\n");
    const r = add(Y(3));
    expect(r.out).toContain("node v18.0.0 is too old");
    expect(r.out).toContain("pnpm 9.15.0 is too old: Ringmaster needs 10 or newer.");
    expect(r.out).toContain("Tailscale 1.94.2 is too old");
    expect(r.calls).toEqual(["sudo apt-get update", "sudo apt-get install nodejs npm", NPM, "in /", "tailscale installer"]);
    expect(r.out).toContain(READY);
  });

  it("stop with the path of one that hides the new one from every user", () => {
    computer("fedora"); node(`${dir}/root/usr/local/bin/node`, "18");
    const r = add(["y"]);
    expect(r.status).toBe(1);
    expect(r.out).toContain(`${dir}/root/usr/local/bin/node is still first for every user here`);
  });

  it("are only named on a system it can't install them on", () => {
    computer("centos"); drop("pnpm", "nft");
    const r = add([]);
    expect([r.status, r.calls]).toEqual([1, []]);
    expect(r.out).toContain("needs nftables and pnpm, for every user of it, and Ringmaster can't install them on this kind of Linux");
  });

  it("wait for a restart when Arch's update brought a new kernel, before and after the packages", () => {
    computer("arch"); drop("nft");
    fs.mkdirSync(`${dir}/root/usr/lib/modules/6.1.0-new`, { recursive: true });
    const r = add([]);
    expect([r.status, r.calls]).toEqual([1, []]);
    expect(r.out).toContain("Restart it, then run this again");
    fs.mkdirSync(`${dir}/root/usr/lib/modules/6.0.0-old`);
    put(`${bin}/pacman`, `#!${BASH}\nrm -r "$DIR/root/usr/lib/modules/6.0.0-old"; shift 2; exec "$DIR/get" "$@"\n`);
    const after = add(["y"]);
    expect([after.status, after.calls]).toEqual([1, ["sudo pacman -Syu --needed nftables"]]);
    expect(after.out).toContain("Restart it, then run this again");
  });

  it("stop at once without systemd or sudo", () => {
    computer("arch"); drop("sudo");
    const r = add([]);
    if (process.getuid?.() !== 0) { expect(r.status).toBe(1); expect(r.out).toContain("This computer has no sudo"); }
    fs.rmSync(`${dir}/root/run`, { recursive: true });
    expect(add([]).out).toContain("doesn't run systemd");
  });

  it("run without sudo for root on a computer that has none", () => {
    computer("debian"); drop("sudo", "nft", "pnpm", "id"); put(`${bin}/id`, "#!/bin/sh\necho 0\n");
    const r = add(Y(2));
    expect(r.out).toContain("    apt-get update && apt-get install nftables\n");
    expect(r.out).toContain("    npm install -g --ignore-scripts");
    expect(r.out).toContain(READY);
  });
});

describe("Tailscale", () => {
  it("is started, turned on or signed in after a yes, and says what to open", () => {
    for (const [state, calls, words] of [
      ["", ["sudo systemctl enable --now tailscaled", "sudo tailscale up"], "its service isn't running"],
      ["NeedsLogin", ["sudo tailscale up"], "This shows a link: open it, and sign in with the account your Ringmaster's computer uses."],
      ["Stopped", ["sudo tailscale up"], "Tailscale is off on this computer"],
    ] as const) {
      computer("arch"); fs.rmSync(log, { force: true }); fs.rmSync(`${dir}/ts`); if (state) say("ts", state);
      const r = add(Y(2));
      expect([r.calls, r.out.includes(words), r.out.includes(READY)]).toEqual([calls, true, true]);
    }
  });
  it("stops after a no, and where the network approves each computer", () => {
    computer("arch"); say("ts", "NeedsLogin");
    const no = add(["n"]); expect([no.status, no.calls]).toEqual([1, []]);
    const wait = add(["y"], { AFTER_UP: "NeedsMachineAuth" });
    expect([wait.status, wait.out.includes("approves each new computer")]).toEqual([1, true]);
  });
});

// --- finding the Ringmaster, and its line ---

const NET = "made-up.ts.net";
const KEY = `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${"B".repeat(43)}`;
const JOIN_SH = '#!/bin/bash\necho "join.sh $# $1 $2" >>"$LOG"; read -r -p "Go on? " a; echo "join.sh heard $a" >>"$LOG"\n';
const SUM = createHash("sha256").update(JOIN_SH).digest("hex");
const c = (n: number) => String(n).padStart(40, "0");
// seven releases, 0.10 after 0.9; the newest is an annotated tag, whose own hash (99) is no commit; and somebody's branch
const REFS = [
  `${c(50)}\tHEAD`, `${c(50)}\trefs/heads/main`, `${c(66)}\trefs/heads/other`, `${c(67)}\trefs/pull/1/head`,
  ...[5, 6, 7, 8, 9].map(n => `${c(n)}\trefs/tags/v0.${n}.0`), `${c(10)}\trefs/tags/v0.10.0`,
  `${c(99)}\trefs/tags/v0.11.0`, `${c(11)}\trefs/tags/v0.11.0^{}`, `${c(68)}\trefs/tags/v0.12.0-beta`,
].join("\n") + "\n";
const lineFor = (name: string, more = {}) => joinLine({ commit: c(11), sum: SUM, host: `${name}.${NET}`, key: KEY, mac: false, ...more });
const pageFor = (line: string) => joinPage({ nonce: "n", studio: "studio", system: "linux", line });

type Peer = { name: string; user?: number; tag?: boolean; off?: boolean; more?: object; net?: string };
/** Everything there, and a network with `peers` in it; `boards` says what the ones with something on 443 answer. */
function network(peers: Peer[], boards: Record<string, { joins?: string; page?: string; status?: number; location?: string }> = {}) {
  computer("arch");
  say("net", JSON.stringify({
    BackendState: "Running", Self: { DNSName: `new.${NET}.`, UserID: 1 },
    Peer: Object.fromEntries(peers.map((p, i) => [`k${i}`, {
      DNSName: `${p.name}.${p.net ?? NET}.`, UserID: p.user ?? 1, Online: !p.off, TailscaleIPs: ["fd7a::1", `100.64.0.${i + 1}`], ...(p.tag ? { Tags: ["tag:board"] } : {}), ...p.more,
    }])),
  }));
  say("boards", JSON.stringify(Object.fromEntries(Object.entries(boards).map(([name, b]) => [`${name}.${NET}`, { joins: "2", page: pageFor(lineFor(name)), status: 200, ...b, address: `100.64.0.${peers.findIndex(p => p.name === name) + 1}` }]))));
  say("refs", REFS); say("join.sh", JOIN_SH);
  put(`${dir}/curl.cjs`, `
const fs = require("fs"), a = process.argv.slice(2), after = f => a[a.indexOf(f) + 1], url = new URL(a.find(x => x.startsWith("https://")));
const log = t => fs.appendFileSync(process.env.LOG, t + "\\n"), D = process.env.DIR;
if (a[0] !== "-q" || a.some(x => /^-[a-zA-Z]*k|^--insecure/.test(x))) { log("BAD CURL " + a.join(" ")); process.exit(2); }
if (url.host === "raw.githubusercontent.com") { log("get " + url.pathname); fs.copyFileSync(D + "/join.sh", after("-o")); process.exit(0); }
if (a.some(x => /^-[a-zA-Z]*L|^--location/.test(x)) || !a.includes("--resolve") || after("--noproxy") !== "*") { log("BAD CURL " + a.join(" ")); process.exit(2); }
const b = JSON.parse(fs.readFileSync(D + "/boards"))[url.host], head = a.includes("-I");
log((head ? "ask " : "page ") + url.host.split(".")[0] + (head ? "" : url.search));
if (!b) process.exit(7);
if (after("--resolve") !== url.host + ":443:" + b.address) { log("WRONG ADDRESS " + after("--resolve")); process.exit(7); }
const h = "HTTP/2 " + b.status + "\\r\\n" + (b.joins ? "X-Ringmaster-Join: " + b.joins + "\\r\\n" : "") + (b.location ? "location: " + b.location + "\\r\\n" : "") + "\\r\\n";
if (head) process.stdout.write(h); else { fs.writeFileSync(after("-D"), h); process.stdout.write(b.page); }
`, 0o644);
  put(`${bin}/curl`, `#!${BASH}\nexec ${NODE} "$DIR/curl.cjs" "$@"\n`);
  put(`${bin}/git`, `#!${BASH}\n[ "$1" = --version ] && { echo "git version 2.55.0"; exit 0; }\necho "refs$([ "$GIT_TERMINAL_PROMPT" = 0 ] && echo ', signed out')\${GIT_CONFIG_COUNT-}\${GIT_CONFIG_PARAMETERS-}\${GIT_DIR-}\${GIT_SSL_NO_VERIFY-}" >>"$LOG"; cat "$DIR/refs"\n`);
  fs.rmSync(log, { force: true }); fs.mkdirSync(`${dir}/tmp`, { recursive: true });
}
const join = (answers: string[]) => { const r = add(answers, { TMPDIR: `${dir}/tmp`, GIT_CONFIG_COUNT: "0", GIT_CONFIG_PARAMETERS: "'a.b=c'", GIT_DIR: "/theirs", GIT_SSL_NO_VERIFY: "1" }); expect(fs.readdirSync(`${dir}/tmp`)).toEqual([]); return r; };
const JOINED = (name: string, commit = c(11)) => [
  `page ${name}?for=linux`, "refs, signed out", `get /iammattq/ringmaster/${commit}/core/join/join.sh`,
  `join.sh 2 ${name}.${NET} ${KEY}`, "join.sh heard y",
];
const ran = (r: { calls: string[] }) => r.calls.some(l => l.startsWith("join.sh"));

describe("finding the Ringmaster", () => {
  it("finds the only one among this person's computers, and runs its script with the name from Tailscale", () => {
    network([{ name: "studio" }, { name: "phone" }, { name: "sleeping", off: true }], { studio: {} });
    const r = join(["y"]);
    expect(r.calls.slice(0, 2).sort()).toEqual(["ask phone", "ask studio"]);
    expect([r.status, r.calls.slice(2)]).toEqual([0, JOINED("studio")]);
    expect(r.out).toContain("✓ Found it: studio");
  });

  it("asks which one when several answer", () => {
    network([{ name: "attic" }, { name: "studio" }], { attic: {}, studio: {} });
    const r = join(["3", "2", "y"]);
    expect(r.out).toMatch(/1 {2}attic\n {2}2 {2}studio\n/);
    expect(r.out).toContain("Type a number from 1 to 2.");
    expect(r.calls.slice(3)).toEqual(JOINED("studio")); // two were asked at first, and the picked one once more
  });

  it("with none of their own, shows the tagged ones and asks only the one that's picked", () => {
    network([{ name: "studio", tag: true, user: 9 }, { name: "printer", tag: true, user: 9 }, { name: "friend", user: 2 }], { studio: {}, printer: {}, friend: {} });
    const r = join(["2", "y"]);
    expect(r.out).toContain("That's normal when its computer has a Tailscale tag.");
    expect(r.out).toMatch(/1 {2}printer\n {2}2 {2}studio\n/);
    expect(r.out).not.toContain("friend");
    expect(r.calls).toEqual(["ask studio", ...JOINED("studio")]);
  });

  it("takes a typed name, short or whole, of a computer in this network only", () => {
    const peers = [{ name: "studio", tag: true, user: 9 }, { name: "friend", user: 2 }, { name: "away", tag: true, off: true }, { name: "guest", user: 7, more: { ShareeNode: true } }, { name: "elsewhere", user: 7, net: "other.ts.net" }];
    for (const typed of ["studio", `Studio.${NET}.`]) {
      network(peers, { studio: {} });
      expect(join([typed, "y"]).calls).toEqual(["ask studio", ...JOINED("studio")]);
    }
    network(peers, { studio: {}, friend: {} });
    const r = join(["guest", "elsewhere.other.ts.net", "studio;id", "away", "friend", "y"]);
    expect(r.out).toContain("No computer called guest is on your Tailscale network.");
    expect(r.out).toContain("No computer called elsewhere.other.ts.net is on");
    expect(r.out).toContain("away isn't on Tailscale right now.");
    expect(r.calls).toEqual(["ask friend", ...JOINED("friend")]); // named by the person, in the same network
  });

  it("never asks somebody else's computer, a shared one or a tagged one by itself", () => {
    network([{ name: "friend", user: 2 }, { name: "guest", more: { ShareeNode: true } }, { name: "lent", more: { AltSharerUserID: 3 } }, { name: "elsewhere", net: "other.ts.net" }, { name: "tagged", tag: true }], { friend: {}, guest: {}, lent: {}, tagged: {} });
    const r = join(["", "", "", "", ""]);
    expect([r.status, r.calls]).toEqual([1, []]);
    expect(r.out).toContain("No Ringmaster was picked, so this computer wasn't added.");
  });

  it("says when the picked one doesn't answer, or isn't a Ringmaster, and asks again", () => {
    network([{ name: "studio", tag: true }, { name: "dark", tag: true }, { name: "website", tag: true }], { studio: {}, website: { joins: "" } });
    const r = join(["dark", "website", "studio", "y"]);
    expect(r.out).toContain("Nothing on dark answers as a board.");
    expect(r.out).toContain("website answers, but not as a Ringmaster");
    expect(r.calls).toEqual(["ask dark", "ask website", "ask studio", ...JOINED("studio")]);
  });

  it("isn't stopped by an old one of their own: one that is ready is taken, and else the tagged ones are shown too", () => {
    network([{ name: "attic" }, { name: "studio" }], { attic: { joins: "closed" }, studio: {} });
    let r = join(["y"]);
    expect(r.out).toContain("✓ Found it: studio");
    expect(r.calls.slice(2)).toEqual(JOINED("studio"));
    network([{ name: "attic" }, { name: "studio", tag: true, user: 9 }], { attic: { joins: "3" }, studio: {} });
    r = join(["2", "y"]);
    expect(r.out).toContain("Ringmaster is on attic, but can't add a computer from there right now.");
    expect(r.out).toMatch(/1 {2}attic\n {2}2 {2}studio\n/);
    expect(r.calls).toEqual(["ask attic", "ask studio", ...JOINED("studio")]);
    fs.rmSync(log);
    r = join(["1"]);
    expect([r.status, r.calls]).toEqual([1, ["ask attic", "ask attic"]]); expect(r.out).toContain("different versions");
  });

  it("stops before the page when it can't add one now, or is of another version, and with nobody else in the network", () => {
    network([{ name: "studio" }], { studio: { joins: "closed" } });
    let r = join([]); expect([r.status, r.calls]).toEqual([1, ["ask studio"]]); expect(r.out).toContain("can't add a computer right now");
    network([{ name: "studio" }], { studio: { joins: "3" } });
    r = join([]); expect([r.status, r.calls]).toEqual([1, ["ask studio"]]); expect(r.out).toContain("different versions");
    network([]);
    r = join([]); expect([r.status, r.calls]).toEqual([1, []]); expect(r.out).toContain("no other computer in it");
  });
});

it("asks for the version and the Tailscale that join.sh does", () => {
  const joinSh = fs.readFileSync(`${ROOT}/core/join/join.sh`, "utf8"), one = (text: string, re: RegExp) => re.exec(text)?.[1];
  expect(one(SCRIPT, /^JOINS=(\w+)/m)).toBe(JOINS);
  expect(one(joinSh, /^JOINS=(\w+)/m)).toBe(JOINS);
  expect(one(joinSh, /Ringmaster needs Tailscale ([\d.]+) or newer/)).toBe(one(SCRIPT, /tailscale_good\(\).*at_least .* (\d+ \d+);/)?.replace(" ", "."));
});

describe("the Ringmaster's line", () => {
  const PLAIN = lineFor("studio");
  it("is refused, and nothing from the page run, when it isn't whole the line Ringmaster makes", () => {
    const esc = (t: string) => pageFor(t);
    const bad: Record<string, string> = {
      "no line": pageFor(""),
      "more shell after it": esc(`${PLAIN}; touch ${dir}/pwned`),
      "more shell before it": esc(`touch ${dir}/pwned; ${PLAIN}`),
      "a second line": esc(`${PLAIN}\ntouch ${dir}/pwned`),
      "shell in the commit": esc(PLAIN.replace(c(11), `$(touch ${dir}/pwned)`)),
      "shell in the key": esc(PLAIN.replace(KEY, `${KEY}"; touch ${dir}/pwned; "`)),
      "a key with options": esc(PLAIN.replace(KEY, `command="id" ${KEY}`)),
      "another kind of key": esc(PLAIN.replace("ssh-ed25519", "ssh-rsa")),
      "a short key": esc(PLAIN.replace(KEY, KEY.slice(0, -1))),
      "another host": esc(lineFor("elsewhere")),
      "another repo": esc(PLAIN.replace("iammattq/ringmaster", "somebody/ringmaster")),
      "another script": esc(PLAIN.replace("join.sh", "other.sh")),
      "a Mac's line": esc(lineFor("studio", { mac: true })),
      "a short commit": esc(PLAIN.replace(c(11), c(11).slice(1))),
      "two lines": pageFor(PLAIN).replace("</pre>", `</pre><pre id="line">x</pre>`),
      "markup in it": pageFor(PLAIN).replace("</pre>", "<b></b></pre>"),
      "a huge page": pageFor(PLAIN) + " ".repeat(262_144),
    };
    for (const [what, page] of Object.entries(bad)) {
      network([{ name: "studio" }], { studio: { page } });
      const r = join(["y"]);
      expect([what, r.status, r.calls]).toEqual([what, 1, ["ask studio", "page studio?for=linux"]]);
      expect(r.out).toContain("nothing from it was run");
    }
    expect(fs.existsSync(`${dir}/pwned`)).toBe(false);
  }, 120_000);

  it("is refused from a redirect or an error, whose page is right otherwise", () => {
    for (const status of [302, 404, 500]) {
      network([{ name: "studio" }], { studio: { status, location: "https://elsewhere.example/join" } });
      const r = join(["y"]);
      expect([r.status, r.calls]).toEqual([1, ["ask studio", "page studio?for=linux"]]);
    }
  });

  it("runs from the same public commits that line.mjs makes lines from, and no others", () => {
    const allowed = publicCommits(REFS);
    expect(allowed).toEqual([11, 10, 9, 8, 7, 50].map(c));
    for (const commit of [...new Set(REFS.match(/^\d{40}/gm)!), c(1)]) {
      network([{ name: "studio" }], { studio: { page: pageFor(lineFor("studio", { commit })) } });
      const r = join(["y"]);
      if (allowed.includes(commit)) expect(r.calls.slice(1)).toEqual(JOINED("studio", commit));
      else { expect([commit, r.status, r.calls]).toEqual([commit, 1, ["ask studio", "page studio?for=linux", "refs, signed out"]]); expect(r.out).toContain("isn't from one of Ringmaster's latest releases"); }
    }
  }, 120_000);

  it("isn't run when the script isn't the one it names, or GitHub can't be asked", () => {
    network([{ name: "studio" }], { studio: {} }); say("join.sh", `${JOIN_SH}# changed\n`);
    let r = join(["y"]); expect([r.status, ran(r)]).toEqual([1, false]); expect(r.out).toContain("isn't the one studio expects");
    network([{ name: "studio" }], { studio: {} }); say("refs", "");
    r = join(["y"]); expect([r.status, ran(r)]).toEqual([1, false]); expect(r.out).toContain("Can't reach Ringmaster's public repo");
  });
});

describe("a download that is cut short", () => {
  const ran = (part: string) => { const r = spawnSync(BASH, ["-s", "--", "--add"], { input: part, cwd: home, encoding: "utf8", env: { PATH: bin, HOME: home, LOG: log, INSTALL_TTY: `${dir}/none` } }); return r.stdout; };
  const whole = SCRIPT.trimEnd(), lines = whole.split("\n");
  it("runs nothing, cut after any line", () => {
    for (let i = 1; i < lines.length; i++) expect([i, ran(lines.slice(0, i).join("\n"))]).toEqual([i, ""]);
    expect(calls()).toEqual([]);
  }, 60_000);
  // a function's name cut in half can be a program's: find_ringmaster, node_ok, short
  it("or anywhere in a function's name, or near the end", () => {
    const cuts = [...SCRIPT.matchAll(/^[a-z_]+(?=\(\))/gm)].flatMap(m => [...m[0]].map((_, i) => m.index + i + 1));
    expect(cuts.map(i => SCRIPT.slice(0, i).split("\n").at(-1))).toEqual(expect.arrayContaining(["find", "node", "sh"]));
    for (let i = whole.length - 30; i < whole.length; i++) cuts.push(i);
    for (const i of cuts) expect([SCRIPT.slice(i - 20, i), ran(SCRIPT.slice(0, i))]).toEqual([SCRIPT.slice(i - 20, i), ""]);
    expect(ran(whole)).toContain("R i n g m a s t e r");
  }, 60_000);
});
