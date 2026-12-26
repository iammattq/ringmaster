// T986: `ringmaster join-line` and the script it hands out. A copy of this checkout's core/ stands in for the installed
// release, with stand-ins for git, curl and tailscale: nothing here reaches the network, and the script itself never runs
// past its checks. The SSH server, the firewall and the undo are tried in core/join/sandbox.sh.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { joinLine, publicCommits } from "../core/join/line.mjs";

const HERE = path.join(__dirname, "..");
const H = "studio.example-tail.ts.net";
const OLD = "a".repeat(40), NOW = "b".repeat(40), TAG = "c".repeat(40);
let d: string, release: string;
const script = fs.readFileSync(`${HERE}/core/join/join.sh`, "utf8");
const sum = createHash("sha256").update(script).digest("hex");

/** Stand-ins, first on PATH. curl serves pub/<commit> and answers 404 (22) for the rest; `-o` as the line uses it. */
const stub = (name: string, body: string) => fs.writeFileSync(`${d}/bin/${name}`, `#!/bin/bash\n${body}\n`, { mode: 0o755 });

beforeAll(() => {
  d = fs.mkdtempSync(path.join(os.tmpdir(), "t986-"));
  release = `${d}/harness/releases/r1`;
  fs.cpSync(`${HERE}/core`, `${release}/core`, { recursive: true, filter: s => !s.includes("node_modules") });
  for (const f of ["bin", "pub", "home", "tmp"]) fs.mkdirSync(`${d}/${f}`);
  stub("git", `echo "$*" >> ${d}/git.log; cat ${d}/refs`);
  stub("curl", `out=; url=; while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift ;; http*) url="$1" ;; esac; shift; done
echo "$url" >> ${d}/curl.log
c="\${url#https://raw.githubusercontent.com/iammattq/ringmaster/}"; f="${d}/pub/\${c%%/*}"
[ -f "$f" ] && [ "\${c#*/}" = core/join/join.sh ] || { echo "curl: (22) The requested URL returned error: 404" >&2; exit 22; }
if [ -n "$out" ]; then cat "$f" > "$out"; else cat "$f"; fi`);
  stub("tailscale", `case "$*" in "status --json --peers=false") echo '{"BackendState":"Running","Self":{"DNSName":"${H}."},"TUN":true}' ;; "serve status --json") cat ${d}/serve ;; *) exit 1 ;; esac`);
  fs.writeFileSync(`${d}/machine.json`, "{}");
});
afterAll(() => fs.rmSync(d, { recursive: true, force: true }));

/** What's public, and what Tailscale serves, for one run. */
function world({ pub = { [NOW]: script } as Record<string, string>, serve = {} as object } = {}) {
  fs.rmSync(`${d}/pub`, { recursive: true }); fs.mkdirSync(`${d}/pub`);
  for (const [c, text] of Object.entries(pub)) fs.writeFileSync(`${d}/pub/${c}`, text);
  fs.writeFileSync(`${d}/refs`, `${OLD}\trefs/heads/main\n${TAG}\trefs/tags/v0.9.0\n${NOW}\trefs/tags/v0.9.0^{}\n`);
  fs.writeFileSync(`${d}/serve`, JSON.stringify(serve));
}
const env = () => ({ ...process.env, HOME: `${d}/home`, TMPDIR: `${d}/tmp`, PATH: `${d}/bin:${process.env.PATH}`, RINGMASTER_HARNESS: `${d}/harness`, RINGMASTER_CONFIG: `${d}/machine.json` });
const run = (args: string[] = [], file = `${release}/core/join/line.mjs`) => {
  const r = spawnSync("node", [file, ...args], { encoding: "utf8", env: env() });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
/** The line pasted in a terminal, with the downloaded script replaced by one that only says it ran. */
const RAN = "#!/bin/bash\necho \"RAN $*\"\n";
const paste = (line: string) => { const r = spawnSync("bash", ["-c", line], { encoding: "utf8", env: env() }); return { code: r.status, all: r.stdout + r.stderr }; };
const key = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI" + "x".repeat(43);
const line = (mac = false) => joinLine({ commit: NOW, sum: createHash("sha256").update(RAN).digest("hex"), host: H, key, mac });

describe("ringmaster join-line", () => {
  it("prints one line, pinned to the public commit whose script is the installed one, with studio's name and key", () => {
    world();
    const r = run();
    expect(r.err).not.toContain("fix:");
    expect(r.code).toBe(0);
    const pub = spawnSync("ssh-keygen", ["-y", "-f", `${d}/home/.ssh/ringmaster_jobs`], { encoding: "utf8" }).stdout.split(" ").slice(0, 2).join(" ").trim();
    expect(r.out).toBe(joinLine({ commit: NOW, sum, host: H, key: pub, mac: false }) + "\n");
    expect(r.err).toContain("If the terminal says FAILED, nothing ran: copy the line again.");
    expect(fs.statSync(`${d}/home/.ssh/ringmaster_jobs`).mode & 0o777).toBe(0o600);
    // the same key again, and a Mac's own checksum program
    expect(run(["mac"]).out).toBe(joinLine({ commit: NOW, sum, host: H, key: pub, mac: true }) + "\n");
  });
  it("falls back to main, and refuses when no public script is the installed one", () => {
    world({ pub: { [NOW]: "older", [OLD]: script } });
    expect(run().out).toContain(`/${OLD}/`);
    world({ pub: { [NOW]: "older" } });
    const r = run();
    expect([r.code, r.out]).toEqual([1, ""]);
    expect(r.err).toContain("isn't public yet");
  });
  it("refuses with Funnel on, on any port, and when Tailscale won't say", () => {
    world({ serve: { AllowFunnel: { [`${H}:8443`]: true } } });
    const r = run();
    expect([r.code, r.out]).toEqual([1, ""]);
    expect(r.err).toContain("Funnel is on");
    world({ serve: { Foreground: { s1: { AllowFunnel: { [`${H}:443`]: true } } } } });
    expect(run().err).toContain("Funnel is on");
    world({ serve: { AllowFunnel: { [`${H}:443`]: false } } });
    expect(run().code).toBe(0);
    fs.writeFileSync(`${d}/serve`, "not json");
    expect(run().err).toContain("won't say what it serves");
  });
  it("refuses from a working copy, and an argument it doesn't know", () => {
    world();
    const r = run([], `${HERE}/core/join/line.mjs`);
    expect([r.code, r.out]).toEqual([1, ""]);
    expect(r.err).toContain("working copy");
    expect(run(["windows"]).code).toBe(2);
  });
  it("looks in the newest five releases by number, then main", () => {
    const c = (n: number) => String(n).repeat(40).slice(0, 40);
    const refs = [`${c(1)}\trefs/heads/main`, `${c(2)}\trefs/tags/v0.9.0`, `${c(3)}\trefs/tags/v0.10.0`, `${c(4)}\trefs/tags/v0.10.0^{}`, `${c(5)}\trefs/tags/nightly`, "warning: x"].join("\n");
    expect(publicCommits(refs)).toEqual([c(4), c(2), c(1)]);
  });
});

describe("the pasted line", () => {
  // a Mac's line differs only in its checksum program
  for (const mac of [false, true]) it(`runs the script when the download matches${mac ? " (Mac's line)" : ""}`, () => {
    world({ pub: { [NOW]: RAN } });
    const r = paste(line(mac));
    expect(r.code).toBe(0);
    expect(r.all).toContain(": OK\n");
    expect(r.all).toContain(`RAN ${H} ${key}`);
  });
  for (const mac of [false, true]) it(`runs nothing when it was changed, cut short, or isn't there${mac ? " (Mac's line)" : ""}`, () => {
    for (const [pub, says] of [[RAN + "#", "FAILED"], [RAN.slice(0, -5), "FAILED"], ["", "FAILED"], [null, "404"]] as const) {
      world({ pub: pub === null ? {} : { [NOW]: pub } });
      const r = paste(line(mac));
      expect(r.code).not.toBe(0);
      expect(r.all).toContain(says);
      expect(r.all).not.toMatch(/^RAN/m); // a temp file can have it in its name
    }
  });
  it("runs nothing when the paste itself is cut, wherever the cut is", () => {
    world({ pub: { [NOW]: RAN } });
    fs.rmSync(`${d}/curl.log`, { force: true });
    for (const whole of [line(), line(true)]) {
      for (let n = "bash -c '".length; n < whole.length; n += 9) paste(whole.slice(0, n));
      paste(whole.slice(0, -1));
    }
    expect(fs.existsSync(`${d}/curl.log`)).toBe(false);
  });
});

describe("the script", () => {
  it("does nothing with a line that isn't complete", () => {
    for (const args of [[H], [H, "ssh-ed25519 AAAA"], [`${H};id`, key], ["studio", key], [H, `${key}\nssh-ed25519 x`], [H, key, "more"]]) {
      const r = spawnSync("bash", [`${HERE}/core/join/join.sh`, ...args], { encoding: "utf8" });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("This line isn’t complete");
    }
  });
  it("setup, start and remove refuse without the admin password", () => {
    for (const a of ["setup", "start", "remove"]) {
      const r = spawnSync("bash", [`${HERE}/core/join/join.sh`, a], { encoding: "utf8" });
      if (process.getuid!() === 0) return;
      expect([r.status, r.stderr.includes("needs the admin password")]).toEqual([1, true]);
    }
  });
  it("downloads nothing itself: the check covers this file alone", () => {
    const code = script.split("\n").filter(l => !/^\s*#/.test(l)).join("\n");
    // words, for a person without Tailscale; and the join request to studio's own board (T987), which keeps nothing it gets
    expect(code.match(/curl [^\n|]*/g)).toEqual(["curl -fsSL https://tailscale.com/install.sh ", `curl -q -s --noproxy '*' --proto =https --resolve "$host:443:$to" "$@"; }`]);
    expect(code).not.toMatch(/\bwget\b|\bgit clone\b/);
  });
});

describe("the wording", () => {
  const NEVER = "You don’t need to open a port, change your router or turn on Tailscale Funnel. If anything asks you to, stop: it isn’t part of this.";
  const guide = fs.readFileSync(`${HERE}/docs/remote.md`, "utf8").split("\n## Add a computer\n")[1] ?? "";
  it("the guide and the script say nobody has to open a port, change a router or turn on Funnel, and nothing asks for it", () => {
    for (const text of [guide, script, fs.readFileSync(`${HERE}/core/join/line.mjs`, "utf8")]) {
      const rest = text.replaceAll(NEVER, "");
      expect(rest).not.toMatch(/router|port[- ]forward|forward(ing)? (a |the )?port|open (a |the |up )?port|(turn|switch) on (tailscale )?funnel|funnel (on|--bg|\d)/i);
    }
    expect(guide).toContain(NEVER);
    expect(script).toContain(NEVER);
  });
  it("the guide gives the undo", () => expect(guide).toContain("sudo ringmaster-computer remove"));
});
