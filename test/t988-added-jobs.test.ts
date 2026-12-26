// T988: jobs on a computer that was added. Which project may go there, what is sent, what comes back, and that a check that
// fails stops it; `ringmaster heavy` end to end with SSH stubbed, and approvals signed by a real key.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { added, trials } from "../core/board/computers.mjs";
import { approve } from "../core/join/approved.mjs";
import { loginFor } from "../core/join/computer.mjs";
import { backLines, jobScript, kindsOf, land, lastCheck, mostAtOnce, noPlace, outProblem, readCheck, refusal, saveKinds, saveTrial, sshArgs, startWith, takeBack, trialOf, wantedOf } from "../core/join/jobs.mjs";
import { heldSlots, longSlots, parseArgs, runHeavy } from "../core/heavy.mjs";
import { pressKeys } from "../core/press-sign.mjs";
import { heavyE2E } from "./helpers/heavy-e2e";
import { keyFile, passkey } from "./helpers/passkey";

const BIN = path.resolve(__dirname, "../bin/ringmaster");
const KEY = `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${"A".repeat(43)}`;
const WHO = { node: "nWorkshop1", host: "workshop.example-tail.ts.net", name: "workshop", address: "100.64.0.9", system: "Linux", account: "sam@example.test" };
const NONCE = "A".repeat(22);

describe("ringmaster heavy on an added computer, ssh stubbed", { timeout: 60_000 }, () => {
  const h = heavyE2E(), mine = passkey();
  let dir: string, laptop: string, home: string, state: string, computers: string, extra: Record<string, string>;
  const read = (f: string) => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };
  /** What reached the computer, a line each: `check`, or `ran`. */
  const reached = () => read(dir + "/reached").trim().split("\n").filter(Boolean);
  const answer = (text: string, exit = 0) => { fs.writeFileSync(dir + "/check", text); fs.writeFileSync(dir + "/check-exit", String(exit)); };
  const settings = (kinds: object | null, id = WHO.node) => fs.writeFileSync(computers + "/settings.json", JSON.stringify(kinds ? { [id]: { kinds } } : {}));
  const keys = () => pressKeys(keyFile(dir, { keys: [mine.entry] }));
  /** The designer's key approves a computer for the project at `root`. */
  const yes = ({ id = NONCE, root = laptop, name = "proj", who = {} }: { id?: string; root?: string; name?: string; who?: object } = {}) => {
    const request = { id, who: { ...WHO, ...who }, key: KEY, code: "K7Q4MX" }, projects = [{ name, root }], more = { keys: keys(), origin: mine.entry.origin, dir: computers };
    const asked = approve({ request, projects, ...more } as any) as any;
    expect(approve({ request, projects, signed: mine.sign(asked.sign.payload), ...more } as any)).toEqual({ ok: true });
  };
  const heavy = (args: string[], over: Record<string, string> = {}) => h.heavy(["t988", ...args], { ...extra, ...over });
  const there = () => `${home}/home`;
  /** What lies in the login's home there, but the Git name each job sets. */
  const inHome = () => fs.readdirSync(there()).filter((f) => f !== ".gitconfig");

  beforeEach(() => {
    ({ dir, laptop, home } = h.paths());
    state = dir + "/state-root"; computers = state + "/.computers";
    fs.mkdirSync(computers, { recursive: true, mode: 0o700 });
    for (const d of ["home", "tmp"]) fs.mkdirSync(`${home}/${d}`);
    fs.writeFileSync(dir + "/pc-bin/pnpm", "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    // to the added computer: the port says so. Its check answers what the test wrote; anything else runs in the fake home
    fs.writeFileSync(dir + "/ssh-added", `#!/usr/bin/env bash
case " $* " in *" -p 2222 "*) ;; *) exec ${dir}/ssh "$@";; esac
printf '%s\\n' "$@" > ${dir}/last-args
for cmd; do :; done
if [[ "$cmd" == *"ringmaster-computer check studio" ]]; then echo check >> ${dir}/reached; cat ${dir}/check; exit "$(cat ${dir}/check-exit)"; fi
[ ! -e ${dir}/lost ] || exit 255
if [[ "$cmd" == *"-printf"* ]]; then [ ! -e ${dir}/no-back ] || exit 1; [ ! -e ${dir}/slow-back ] || exec sleep 30; fi
echo ran >> ${dir}/reached; printf '%s\\n' "$cmd" >> ${dir}/sent
# the job's own connection: a refused one never opens, a cut one opens and goes before anything it says gets here
if [ "$1" = -E ] && [ -e ${dir}/refused ]; then cat ${dir}/refused > "$2"; exit 255; fi
if [ "$1" = -E ] && [ -e ${dir}/cut ]; then cat ${dir}/cut > "$2"; cd ${home}; env -i HOME=${home} PATH="$PATH" bash -c "$cmd" >/dev/null 2>&1; exit 255; fi
# as over SSH: nothing of this computer's environment goes along
cd ${home} && exec env -i HOME=${home} PATH="\${ADDED_PATH:-$PATH}" bash -c "$cmd"
`, { mode: 0o755 });
    // the saved keys' file is root's and has no override: the test reads its own by changing the two values as they load
    const k = keyFile(dir, { keys: [mine.entry] });
    fs.writeFileSync(dir + "/keys.mjs", `import { registerHooks } from "node:module";
registerHooks({ load(url, c, next) { const r = next(url, c); if (!url.endsWith("/core/press-sign.mjs")) return r;
  return { ...r, source: Buffer.from(r.source).toString().replace('"/etc/ringmaster/press-keys.json"', ${JSON.stringify(JSON.stringify(k.file))}).replace("owner = 0", "owner = ${k.owner}") }; } });
`);
    extra = { HEAVY_SSH: dir + "/ssh-added", RINGMASTER_STATE_ROOT: state, NODE_OPTIONS: `--import ${dir}/keys.mjs`, HEAVY_POLL_MS: "50" };
    settings({ suite: 1, build: 1, capture: 1 });
    answer(`approval ${NONCE}\nok\n`);
  });

  it("runs the version being tested, uncommitted edits too, and sends no Git history", () => {
    yes();
    fs.writeFileSync(laptop + "/look.sh", `echo "files" $(git ls-files); echo "commits $(git rev-list --count --all) on $(git branch --show-current)"; echo "changed [$(git status --porcelain)]"; echo "mode $(stat -c %a job.sh)"; echo "said $(git log --format=%s)"; git cat-file -e ${h.sh(laptop, "git", "rev-parse", "HEAD").trim()} 2>/dev/null && echo "knows this repo's commit: yes" || echo "knows this repo's commit: no"\n` + 'echo made > "$HEAVY_OUT/a.txt"; mkdir "$HEAVY_OUT/in"; echo two > "$HEAVY_OUT/in/b.txt"; ln -s /etc/hostname "$HEAVY_OUT/link"; echo no > "$HEAVY_OUT/.bashrc"\n');
    const out = dir + "/back", r = heavy(["--kind", "suite", "--on", "workshop", "--out", out, "sh", "look.sh"]);
    expect([r.code, r.err]).toEqual([0, expect.not.stringContaining("brought nothing")]);
    expect(r.out).toContain("on workshop: asked, suite");
    expect(r.out).toMatch(/on workshop \(exit 0\)/);
    // a repo of one commit, with the files as they are: what a project's own tests ask git about
    expect(r.out).toContain("files .ringmaster/config.json job.sh look.sh package.json pnpm-lock.yaml\ncommits 1 on run\nchanged []\nmode 644\n");
    expect(h.sh(laptop, "git", "log", "--format=%s")).toBe("init\n");
    expect(r.out).toContain("said The version being tested");
    expect(r.out).toContain("knows this repo's commit: no");
    expect(reached()).toEqual(["check", "ran", "ran", "ran"]);
    // files and folders come back; a link doesn't, nor a name that starts with a dot
    expect(fs.readdirSync(out).sort()).toEqual(["a.txt", "in"]);
    expect(read(out + "/in/b.txt")).toBe("two\n");
    expect(r.err).toContain("1 file from workshop left out");
    // nothing of the project is left there
    expect(inHome()).toEqual(["suite-0.lock"]);
    expect(fs.readdirSync(home + "/tmp")).toEqual([]);
    expect(JSON.parse(read(dir + "/state/heavy-times.jsonl"))).toMatchObject({ machine: WHO.node, code: 0 });
  });

  it("gives the command's own exit, and leaves nothing there when no files were asked for", () => {
    yes();
    const r = heavy(["--kind", "suite", "--on", "Workshop", "sh", "job.sh"]);
    expect([r.code, r.out]).toEqual([3, expect.stringContaining("ran on added workers=10 v1")]);
    expect(inHome()).toEqual(["suite-0.lock"]);
  });

  it("is never reached for a project that wasn't picked", () => {
    yes({ root: dir + "/another", name: "Another" });
    const r = heavy(["--kind", "suite", "--on", "workshop", "sh", "job.sh"]);
    expect([r.code, r.err]).toEqual([75, expect.stringContaining("you didn’t pick proj for workshop")]);
    expect(reached()).toEqual([]);
  });

  it("takes a member's worktree of the project as the project", () => {
    yes();
    const tree = dir + "/tree";
    h.sh(laptop, "git", "worktree", "add", "-q", "--detach", tree);
    const r = spawnSync(BIN, ["heavy", "t988", "--kind", "suite", "--on", "workshop", "sh", "job.sh"], { cwd: tree, env: h.env(extra), encoding: "utf8" });
    expect([r.status, r.stdout]).toEqual([3, expect.stringContaining("ran on added")]);
  });

  it("is never sent another repo's files, whatever project the environment names", () => {
    const other = dir + "/another";
    fs.mkdirSync(other);
    h.sh(other, "git", "init", "-q");
    yes({ root: other, name: "Another" });
    // its own checkout is the only thing it was picked for: this one's files, under its name, stay here
    const r = heavy(["--kind", "suite", "--on", "workshop", "sh", "job.sh"], { RINGMASTER_PROJECT: other });
    expect([r.code, r.err]).toEqual([75, expect.stringContaining("these files aren't another's")]);
    expect(reached()).toEqual([]);
  });

  it("is never reached on a line someone wrote in the file, with no signature", () => {
    yes();
    const f = computers + "/approved.json", list = JSON.parse(read(f));
    list[0].signed.payload = list[0].signed.payload.replace("K7Q4MX", "K7Q4MY");
    fs.writeFileSync(f, JSON.stringify(list));
    expect(heavy(["--kind", "suite", "--on", "workshop", "sh", "job.sh"]).code).toBe(75);
    expect(reached()).toEqual([]);
  });

  it("gets nothing on an older approval once a newer one exists", () => {
    yes(); yes({ id: "B".repeat(22) });
    // the computer still holds the older one
    const r = heavy(["--kind", "suite", "--on", "workshop", "sh", "job.sh"]);
    expect([r.code, r.err]).toEqual([75, expect.stringContaining("it was set up with another approval than your newest")]);
    expect(reached()).toEqual(["check"]);
    // and an older signature put back here doesn't fit a computer that holds the newer one
    yes(); answer(`approval ${"B".repeat(22)}\nok\n`);
    expect(heavy(["--kind", "suite", "--on", "workshop", "sh", "job.sh"]).code).toBe(75);
    expect(reached()).toEqual(["check", "check"]);
  });

  it("gets nothing when its check fails, and no more work by itself after that", () => {
    yes(); answer(`approval ${NONCE}\nno firewall\n`, 1);
    const off = { STUB_PC: "off" }, r = heavy(["--kind", "suite", "sh", "job.sh"], off);
    // the PC is off: this one goes on to the laptop
    expect(r.err).toContain("its firewall rules are gone, so a job could reach your other devices; nothing ran there");
    expect([r.code, r.out]).toEqual([3, expect.stringContaining("on laptop: pc off")]);
    expect(reached()).toEqual(["check"]);
    expect(lastCheck(WHO.node, computers)).toMatchObject({ state: "failed" });
    heavy(["--kind", "suite", "sh", "job.sh"], off);
    expect(reached()).toEqual(["check"]);
  });

  it("lets go of a job that never started there: the next machine takes it, and one sent by name says why", () => {
    yes();
    const off = { STUB_PC: "off" };
    const never = (why: string) => {
      const r = heavy(["--kind", "suite", "sh", "job.sh"], off);
      expect(r.err).toContain(`workshop: ${why}; nothing ran there`);
      expect([r.code, r.out]).toEqual([3, expect.stringContaining("ran on laptop")]);
      const named = heavy(["--kind", "suite", "--on", "workshop", "sh", "job.sh"]);
      expect([named.code, named.out, named.err]).toEqual([75, expect.not.stringContaining("ran on"), expect.stringContaining(`workshop: ${why}; nothing ran there`)]);
      expect(inHome().filter((f) => f !== "suite-0.lock")).toEqual([]);
      expect(fs.readdirSync(home + "/tmp")).toEqual([]);
    };
    fs.writeFileSync(dir + "/lost", ""); never("the files couldn’t be copied there"); fs.rmSync(dir + "/lost");
    // its dependencies don't install
    fs.writeFileSync(dir + "/pc-bin/pnpm", "#!/bin/sh\nexit 1\n"); never("the project’s dependencies couldn’t be installed there");
    fs.writeFileSync(dir + "/pc-bin/pnpm", "#!/bin/sh\nexit 0\n");
    const real = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
    fs.writeFileSync(dir + "/pc-bin/git", `#!/bin/sh\n[ "$PWD" != "${there()}/suite-0/tree" ] || exit 1\nexec ${real} "$@"\n`, { mode: 0o755 });
    never("its files couldn’t be made a Git repo there");
  });

  it("runs a job nowhere else when its link goes during the install: it may have started there, unseen", () => {
    yes();
    const job = ["sh", "-c", `echo x >> ${dir}/times`];
    // ssh's own words, and none at all
    for (const said of ["Timeout, server not responding.\n", ""]) for (const on of [[], ["--on", "workshop"]]) {
      fs.writeFileSync(dir + "/cut", said); fs.rmSync(dir + "/times", { force: true });
      const r = heavy(["--kind", "suite", ...on, ...job], { STUB_PC: "off" });
      expect([r.code, r.out, r.err]).toEqual([76, expect.not.stringContaining("on laptop"), expect.stringContaining("lost workshop after 1 min: the link dropped")]);
      expect(read(dir + "/times")).toBe("x\n");
    }
  });

  it("goes to the next machine when the connection for the job never opened", () => {
    yes();
    for (const said of ["ssh: connect to host 100.64.0.9 port 2222: Connection refused\n", "kex_exchange_identification: Connection closed by remote host\nConnection closed by 100.64.0.9 port 2222\n"]) {
      fs.writeFileSync(dir + "/refused", said); fs.rmSync(dir + "/times", { force: true });
      const job = ["--kind", "suite", "sh", "-c", `echo x >> ${dir}/times`], r = heavy(job, { STUB_PC: "off" });
      expect([r.code, r.out, r.err]).toEqual([0, expect.stringContaining("on laptop: pc off"), expect.stringContaining("workshop: it couldn’t be reached for the job; nothing ran there")]);
      expect(heavy(["--on", "workshop", ...job]).code).toBe(75);
      expect(read(dir + "/times")).toBe("x\n");
    }
  });

  it("takes the uploaded files away when its link goes before the job is seen to start, though none were asked for", () => {
    yes(); fs.writeFileSync(dir + "/refused", "Timeout, server not responding.\n"); // the link opened, and the job never got there
    const r = heavy(["--kind", "suite", "--on", "workshop", "sh", "job.sh"]);
    expect([r.code, r.err]).toEqual([76, expect.stringContaining("lost workshop")]);
    expect(inHome()).toEqual(["suite-0.lock"]);
  });

  it("can commit in a test: the job has a Git name there, which a repo's own settings override", () => {
    yes();
    fs.writeFileSync(laptop + "/commit.sh", 'git init -q "$TMPDIR/r"; cd "$TMPDIR/r"; git commit -q --allow-empty -m a; git config user.name own; git commit -q --allow-empty -m b; echo "by $(git log --format=%an | tr "\\n" " ")"\n');
    const own = there() + "/.gitconfig", works = () => {
      const r = heavy(["--kind", "suite", "--on", "workshop", "sh", "commit.sh"]);
      expect([r.code, r.out]).toEqual([0, expect.stringContaining("by own ringmaster \n")]);
      expect(fs.lstatSync(own).isFile()).toBe(true);
    };
    works();
    // whatever an earlier job left in its place: a folder, or a link to one, whose files stay
    fs.rmSync(own); fs.mkdirSync(own); fs.writeFileSync(own + "/x", ""); works();
    fs.mkdirSync(dir + "/else"); fs.writeFileSync(dir + "/else/x", ""); fs.rmSync(own); fs.symlinkSync(dir + "/else", own); works();
    expect(fs.readdirSync(dir + "/else")).toEqual(["x"]);
  });

  it("never runs a job again elsewhere once its command started", () => {
    yes();
    const r = heavy(["--kind", "suite", "sh", "-c", `echo x >> ${dir}/times; exit 1`], { STUB_PC: "off" });
    expect([r.code, read(dir + "/times")]).toEqual([1, "x\n"]);
  });

  it("asks for the newest approval once a place is free: one can be made while the job waits", async () => {
    yes();
    const held = h.hold("heavy-nWorkshop1-suite", "another job");
    const run = h.heavyAsync(["t988", "--kind", "suite", "--on", "workshop", "sh", "job.sh"], extra);
    await h.wait(1500);
    expect(reached()).toEqual([]);
    yes({ id: "B".repeat(22) }); answer(`approval ${"B".repeat(22)}\nok\n`);
    held.kill();
    expect((await run).code).toBe(3);
    expect(lastCheck(WHO.node, computers)).toMatchObject({ state: "ok" });
  });

  it("takes a job by itself when the PC is off, of a kind it takes, and never a benchmark", () => {
    yes(); settings({ suite: 1, build: 0, capture: 0 });
    const off = { STUB_PC: "off" };
    expect(heavy(["--kind", "suite", "sh", "job.sh"], off).out).toContain("on workshop: pc off");
    expect(heavy(["--kind", "build", "sh", "job.sh"], off).out).toContain("on laptop: pc off");
    expect(heavy(["--kind", "bench", "sh", "job.sh"], off).out).toContain("on laptop: pc off");
    expect(reached()).toEqual(["check", "ran", "ran"]);
  });

  it("gets no job by itself that sets variables it isn't sent", () => {
    yes();
    expect(heavy(["--kind", "suite", "sh", "job.sh"], { STUB_PC: "off", HEAVY_ENV: "SPEED", SPEED: "1" }).out).toContain("on laptop: pc off");
    expect(reached()).toEqual([]);
  });

  it("uses the login made at the approval, whatever the project is called now", () => {
    yes({ name: "Old name" });
    expect(heavy(["--kind", "suite", "--on", "workshop", "sh", "job.sh"]).code).toBe(3);
    expect(read(dir + "/last-args")).toContain(`${loginFor({ name: "Old name", root: laptop })}@`);
  });

  it("stops an install still running when its link goes, and frees its place", async () => {
    const slow = `echo $$ > ${dir}/installing; exec sleep 300`;
    fs.mkdirSync(there() + "/.in-tok");
    const c = spawn("bash", ["-c", jobScript({ slot: "suite-0", cmd: ["true"], token: "tok", install: slow })], { env: h.env({ HOME: home }), stdio: ["pipe", "ignore", "ignore"] });
    const ended = new Promise((done) => c.once("close", done));
    for (let i = 0; i < 200 && !read(dir + "/installing").trim(); i++) await h.wait(50);
    const pid = Number(read(dir + "/installing"));
    expect(pid).toBeGreaterThan(1);
    c.stdin!.end();
    expect(await ended).toBe(143);
    expect(() => process.kill(pid, 0)).toThrow();
    expect(spawnSync("flock", ["-n", there() + "/suite-0.lock", "true"]).status).toBe(0);
  });

  it("gets nothing by itself while the PC takes it, or before its trial", () => {
    yes();
    expect(heavy(["--kind", "suite", "--on", "pc", "sh", "job.sh"], { STUB_PC: "off" }).code).toBe(75);
    settings(null);
    expect(heavy(["--kind", "suite", "--on", "workshop", "sh", "job.sh"]).err).toContain("workshop hasn’t had its trial yet");
    expect(reached()).toEqual([]);
  });

  it("never runs the PR check or the landing queue's suite, asked by name or not", () => {
    yes();
    const env = h.env({ ...extra, STUB_PC: "off" }), lands = (on: string) => runHeavy("pr check", "sh job.sh", { commit: "HEAD", on, cwd: laptop, env } as any) as any;
    expect(lands("workshop")).toMatchObject({ state: "unrun", taken: false, code: 75, why: expect.stringContaining("their pass lets work land") });
    expect(lands("pc")).toMatchObject({ state: "unrun", code: 75 });
    const r = heavy(["--kind", "suite", "sh", "job.sh"], { STUB_PC: "off", HEAVY_LANDS: "1" });
    expect([r.code, r.out]).toEqual([3, expect.stringContaining("on laptop: pc off")]);
    // nor by way of a check whose command calls heavy itself
    const inner = heavy(["--kind", "suite", "sh", "-c", `${BIN} heavy inner --kind suite --on workshop sh job.sh`], { STUB_PC: "off", HEAVY_LANDS: "1" });
    expect([inner.code, inner.err]).toEqual([75, expect.stringContaining("their pass lets work land")]);
    expect(reached()).toEqual([]);
  });

  it("isn't told what this computer's environment holds", () => {
    yes();
    fs.writeFileSync(laptop + "/env.sh", 'echo "[$TOKEN_FOR_TEST] [$TEST_WORKERS]"\n');
    const r = heavy(["--kind", "suite", "--on", "workshop", "sh", "env.sh"], { HEAVY_ENV: "TOKEN_FOR_TEST", TOKEN_FOR_TEST: "hush", TEST_WORKERS: "3" });
    expect(r.out).toContain("[] [3]");
    expect(r.err).toContain("HEAVY_ENV isn't sent to an added computer");
    expect(read(dir + "/sent")).not.toContain("hush");
  });

  it("reads this computer's output folder in the command as the one there", () => {
    yes();
    const out = dir + "/shots";
    const r = heavy(["--kind", "capture", "--on", "workshop", "--out", out, "sh", "-c", `echo made > "${out}/one.png"; echo "$CAPDIR"`], { CAPDIR: out });
    expect([r.code, r.err]).toEqual([0, expect.any(String)]);
    expect(r.out).toContain(`${there()}/capture-0/out`);
    expect(fs.readdirSync(out)).toContain("one.png");
    // where a word ends too, not only before a "/"
    const two = heavy(["--kind", "capture", "--on", "workshop", "--out", out, "sh", "-c", `CAPDIR=${out} sh -c 'echo two > "$CAPDIR/two.png"; echo "at $CAPDIR"'`]);
    expect([two.code, two.out]).toEqual([0, expect.stringContaining(`at ${there()}/capture-0/out\n`)]);
    expect(fs.readdirSync(out)).toContain("two.png");
  });

  it("reads that folder named from the home folder too, and no other whose name only starts the same", () => {
    vi.stubEnv("HOME", dir);
    try {
      const named = (cmd: string) => jobScript({ slot: "suite-0", cmd: ["sh", "-c", cmd], token: "tok", out: "out", local: dir + "/my shots" }).split('"$HEAVY_OUT"').length, none = named("true");
      // the script holds the command twice: with perl there, and without
      for (const [cmd, times] of [["A=~/my shots; b", 1], ["ls $HOME/my shots/x", 1], ["ls ${HOME}/my shots", 1], [`A="${dir}/my shots";B=${dir}/my shots`, 2], [`ls ${dir}/my shots-2 x~/my shots ~/my shots2`, 0], [`ls /var${dir}/my shots ../${dir}/my shots x$HOME/my shots`, 0], [`a file://${dir}/my shots -o${dir}/my shots --out=${dir}/my shots`, 3],
        [`\${D:-${dir}/my shots} \${D:+${dir}/my shots} file=@${dir}/my shots`, 3], ["${D:-~/my shots}", 1], [`a-${dir}/my shots b+${dir}/my shots`, 0]] as [string, number][]) expect([cmd, (named(cmd) - none) / 2]).toEqual([cmd, times]);
    } finally { vi.unstubAllEnvs(); }
  });

  it("stops at its limit, and leaves nothing running there", () => {
    yes();
    const r = heavy(["--kind", "suite", "--on", "workshop", "--limit", "0.03", "sh", "-c", "sleep 61.7"]);
    expect([r.code, r.err]).toEqual([124, expect.stringContaining("stopped at its limit")]);
    expect(inHome()).toEqual(["suite-0.lock"]);
  });

  it("leaves none of the project's files there when files were asked for and don't come: its limit, a failed or slow copy", () => {
    yes();
    const job = (over = {}, ...more: string[]) => heavy(["--kind", "suite", "--on", "workshop", "--out", dir + "/back", ...more], over), left = () => [inHome(), fs.readdirSync(home + "/tmp")];
    expect(job({}, "--limit", "0.03", "sh", "-c", "sleep 61.7").code).toBe(124);
    expect(left()).toEqual([["suite-0.lock"], []]);
    fs.writeFileSync(dir + "/no-back", "");
    expect(job({}, "true")).toMatchObject({ code: 0, err: expect.stringContaining("brought nothing back") });
    expect(left()).toEqual([["suite-0.lock"], []]);
    fs.renameSync(dir + "/no-back", dir + "/slow-back");
    expect(job({ HEAVY_COPY_MS: "3000" }, "true").err).toContain("they took longer than 3 s");
    expect(left()).toEqual([["suite-0.lock"], []]);
  });

  it("leaves none there either when its link goes while it runs, or while its files are sent", async () => {
    const start = (script: string, stdout: "ignore" | "pipe" = "ignore") => { const c = spawn("bash", ["-c", script], { env: h.env({ HOME: home }), stdio: ["pipe", stdout, "ignore"] }); return { c, ended: new Promise((done) => c.once("close", done)) }; };
    fs.mkdirSync(there() + "/.in-tok");
    const job = start(jobScript({ slot: "suite-0", cmd: ["sh", "-c", `echo x > ${dir}/runs; sleep 61.7`], out: "out", token: "tok", install: "true" }));
    for (let i = 0; i < 200 && !read(dir + "/runs"); i++) await h.wait(50);
    expect(inHome().sort()).toEqual(["suite-0", "suite-0.lock"]);
    job.c.stdin!.end();
    expect(await job.ended).toBe(143);
    expect(inHome()).toEqual(["suite-0.lock"]);
    fs.mkdirSync(there() + "/suite-0/out", { recursive: true }); fs.writeFileSync(there() + "/suite-0/out/big", Buffer.alloc(4 << 20));
    const back = start(backLines("suite-0", "out"), "pipe");
    back.c.stdout!.once("data", () => back.c.stdout!.destroy());
    await back.ended;
    expect(inHome()).toEqual(["suite-0.lock"]);
    // and not the folder of the place's next job, which holds its lock by then
    const next = spawn("flock", [there() + "/suite-0.lock", "sh", "-c", `echo x > ${dir}/next; exec sleep 60`], { stdio: "ignore" });
    try {
      for (let i = 0; i < 200 && !read(dir + "/next"); i++) await h.wait(50);
      fs.mkdirSync(there() + "/suite-0/out", { recursive: true });
      const late = start(backLines("suite-0", "out").replace("flock -w 10", "flock -w 1"));
      expect(await late.ended).toBe(1);
      expect(inHome().sort()).toEqual(["suite-0", "suite-0.lock"]);
    } finally { next.kill(); }
  });

  it("looks again at where files go right before they are copied there", () => {
    yes();
    const out = dir + "/back";
    // a repo made in that folder while the job ran
    const r = heavy(["--kind", "suite", "--on", "workshop", "--out", out, "sh", "-c", `echo a > "$HEAVY_OUT/a"; mkdir -p ${dir}/./back/in; git init -q ${dir}/./back/in`]);
    expect([r.code, r.err]).toEqual([0, expect.stringMatching(/brought nothing back .*own files/)]);
    expect(fs.readdirSync(out)).toEqual(["in"]);
  });

  describe("its trial", () => {
    /** Every program there but the ones a trial asks about, which a test puts there itself. */
    const programs = (...has: ("pnpm" | "chromium")[]) => {
      const bin = dir + "/added-bin", ours = /^(node|npm|pnpm|nproc|chromium.*|google-chrome.*)$/;
      fs.rmSync(bin, { recursive: true, force: true }); fs.mkdirSync(bin);
      for (const d of ["/usr/bin", "/bin"]) for (const f of fs.readdirSync(d)) if (!ours.test(f) && !fs.existsSync(`${bin}/${f}`)) try { fs.symlinkSync(`${d}/${f}`, `${bin}/${f}`); } catch {}
      fs.symlinkSync(process.execPath, bin + "/node");
      const put = (f: string, body: string) => fs.writeFileSync(`${bin}/${f}`, "#!/bin/sh\n" + body + "\n", { mode: 0o755 });
      put("nproc", "echo 32");
      if (has.includes("pnpm")) put("pnpm", "exit 0");
      if (has.includes("chromium")) put("chromium", `for a; do case "$a" in --dump-dom) echo "<p>drawn by [$(cat ${dir}/renderer)]</p>";; --screenshot=*) printf '\\211PNG\\r\\n\\032\\nrest' > "\${a#*=}";; esac; done`);
      return { ADDED_PATH: bin };
    };
    const trial = (how: string[] = [], over: Record<string, string> = {}) => new Promise<{ code: number | null; err: string }>((done) => {
      const c = spawn(process.execPath, [path.resolve(__dirname, "../core/join/trial.mjs"), WHO.node, ...how], { cwd: laptop, env: h.env({ ...extra, TRIAL_WAIT_MS: "4000", ...over }) });
      let err = ""; c.stderr.on("data", (d) => (err += d)); c.on("exit", (code) => done({ code, err }));
    });
    const kinds = () => trialOf(WHO.node, computers)?.kinds;
    beforeEach(() => { settings(null); fs.writeFileSync(dir + "/renderer", "ANGLE (AMD, Radeon)"); yes(); });

    it("runs one small job of each kind there, and sets how many it starts with", async () => {
      expect(await trial([], programs("pnpm", "chromium"))).toEqual({ code: 0, err: "" });
      expect(kinds()).toEqual({ suite: { ok: true }, build: { ok: true }, capture: { ok: true } });
      const { threads, memory } = trialOf(WHO.node, computers);
      expect(threads).toBe(32);
      expect(wantedOf(WHO.node, computers)).toEqual(startWith({ threads, memory }));
      expect(inHome()).toEqual(["trial-0.lock"]);
      // none of the project's files went there
      expect(read(dir + "/sent")).not.toContain("job.sh");
      expect(heavy(["--kind", "suite", "--on", "workshop", "sh", "job.sh"]).code).toBe(3);
    });

    it("gives no captures to one whose Chrome draws in software, or that has none", async () => {
      settings({ suite: 2, build: 1, capture: 4 });
      fs.writeFileSync(dir + "/renderer", "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))");
      await trial([], programs("pnpm", "chromium"));
      expect(kinds()).toMatchObject({ suite: { ok: true }, build: { ok: true }, capture: { ok: false, why: "Chrome doesn’t draw with a graphics card there" } });
      expect(kindsOf(WHO.node, computers)).toEqual({ suite: 2, build: 1, capture: 0 });
      await trial([], programs("pnpm"));
      expect(kinds().capture.why).toBe("Chrome or Chromium isn’t installed there for every user");
      // what the designer chose is kept, and counts again once it works
      fs.writeFileSync(dir + "/renderer", "ANGLE (AMD, Radeon)");
      await trial([], programs("pnpm", "chromium"));
      expect(kindsOf(WHO.node, computers)).toEqual({ suite: 2, build: 1, capture: 4 });
    });

    it("says what a project needs that isn't there, and runs nothing", async () => {
      const none = programs("chromium");
      fs.rmSync(none.ADDED_PATH + "/git");
      await trial([], none);
      expect(kinds().suite.why).toBe("Git and pnpm aren’t installed there for every user");
      fs.rmSync(dir + "/reached");
      await trial([], programs("chromium"));
      expect(kinds()).toMatchObject({ suite: { ok: false, why: "pnpm isn’t installed there for every user" }, build: { ok: false }, capture: { ok: false } });
      expect(reached()).toEqual(["check", "ran"]);
      expect(heavy(["--kind", "suite", "--on", "workshop", "sh", "job.sh"]).err).toContain("workshop takes no tests");
    });

    it("counts a computer that stops answering as a failed check", async () => {
      fs.writeFileSync(dir + "/lost", "");
      expect((await trial([], programs("pnpm", "chromium"))).code).toBe(0);
      expect(lastCheck(WHO.node, computers)).toMatchObject({ state: "failed", why: "it stopped answering while it was tried out" });
      expect(kinds()).toBeUndefined();
    });

    it("waits for one just approved to finish setting up, and asks another once", async () => {
      answer(`approval ${"B".repeat(22)}\nok\n`);
      await trial([], programs("pnpm", "chromium"));
      expect(reached()).toEqual(["check"]);
      const run = trial(["--new"], programs("pnpm", "chromium"));
      await expect.poll(() => reached().length, { timeout: 10_000 }).toBeGreaterThan(2);
      answer(`approval ${NONCE}\nok\n`);
      await run;
      expect(kinds().suite).toEqual({ ok: true });
    });

    it("tries only a computer the designer approved", async () => {
      fs.rmSync(computers + "/approved.json");
      expect(await trial()).toMatchObject({ code: 1, err: expect.stringContaining("no approved computer") });
      expect(reached()).toEqual([]);
    });
  });
});

describe("the way there", () => {
  const h = heavyE2E();
  it("uses its own key, the server key that was signed, and none of this person's SSH settings", () => {
    const dir = h.paths().dir + "/c", c = { id: "n1", name: "workshop", address: "100.64.0.9", hostKey: KEY };
    const a = sshArgs(c, "rm-tally-1a2b3c", dir);
    expect(a.slice(0, 2)).toEqual(["-F", "none"]);
    expect(a.at(-1)).toBe("rm-tally-1a2b3c@100.64.0.9");
    for (const o of ["StrictHostKeyChecking=yes", `UserKnownHostsFile="${dir}/known-n1"`, "GlobalKnownHostsFile=/dev/null", "IdentitiesOnly=yes", "ClearAllForwardings=yes", "ForwardAgent=no", "ControlPath=none"]) expect(a).toContain(o);
    expect(fs.readFileSync(dir + "/known-n1", "utf8")).toBe(`[100.64.0.9]:2222 ${KEY}\n`);
    expect(() => sshArgs({ ...c, id: "../x" }, "rm-a", dir)).toThrow();
  });
  it("asks about the signature first, then the computer", () => {
    const c = { id: "n1", name: "workshop", system: "Linux" }, look = () => { throw new Error("connected"); };
    expect(refusal(c, { project: { name: "Tally", root: "/x" }, kind: "suite", keys: { state: "none" }, dir: h.paths().dir, look } as any)).toBe("you didn’t pick Tally for workshop");
  });
  it("gives a project a login of its own", () => {
    expect(loginFor({ name: "Tally", root: "/a" })).not.toBe(loginFor({ name: "Tally", root: "/b" }));
    expect(parseArgs(["x", "--on", "workshop", "true"]).on).toBe("workshop");
    expect(() => parseArgs(["x", "--on", "-oProxyCommand=x", "true"])).toThrow();
    expect(() => parseArgs(["x", "--on", "workshop", "--kind", "bench", "--later", "true"])).toThrow();
  });
});

describe("what a check means", () => {
  const say = (stdout: string, status = 0, stderr = "") => readCheck({ status, stdout, stderr }, NONCE);
  it("is fine only for the newest approval, and `ok` alone", () => {
    expect(say(`approval ${NONCE}\nok\n`)).toEqual({ state: "ok", why: "" });
    for (const bad of [say(`approval ${NONCE}\nok\nok\n`), say(`approval ${NONCE}\n`), say("ok\n"), say(`approval ${NONCE}\nok\n`, 1), say("approval \nok\n"), say(`approval ${NONCE}x\nok\n`)]) expect(bad.state).toBe("failed");
    expect(say(`approval ${NONCE}\nno home\n`, 1).why).toContain("home folder");
  });
  it("tells one that is off from one that isn't the computer you approved", () => {
    expect(say("", 255, "ssh: connect to host 100.64.0.9 port 2222: Connection timed out").state).toBe("off");
    expect(say("", 255, "Host key verification failed.").state).toBe("failed");
    expect(say("", 255, "rm-x@100.64.0.9: Permission denied (publickey).").state).toBe("failed");
  });
});

describe("what comes back", () => {
  const h = heavyE2E();
  const into = () => { const d = h.paths().dir + "/into"; fs.mkdirSync(d); return d; };
  const take = (dir: string, parts: (string | Buffer)[], most = {}) => takeBack(Readable.from(parts.map((p) => Buffer.from(p as string))), dir, most);
  it("is files, whatever way the bytes are cut up", async () => {
    const dir = into(), all = "3 a.txt\0abc0 empty\x005 in/b c.txt\0" + "x\0y\nzend\0";
    expect(await take(dir, all.split(""))).toEqual({ files: 3, dropped: 0 });
    expect([fs.readFileSync(dir + "/a.txt", "utf8"), fs.readFileSync(dir + "/empty", "utf8"), fs.readFileSync(dir + "/in/b c.txt", "utf8")]).toEqual(["abc", "", "x\0y\nz"]);
  });
  it("never lands outside its folder", async () => {
    const dir = into();
    for (const name of ["../x", "a/../../x", "/etc/x", "a//b", ".bashrc", "a/.git/hooks/x", "a\nb", "a\x1b[2J", ".", "HEAD", "a/head", "\u200c.git", "HE\u200bAD"]) expect([name, await take(dir, [`1 ${name}\0x`, "end\0"])]).toEqual([name, { files: 0, dropped: 1 }]);
    expect(fs.readdirSync(dir)).toEqual([]);
    expect(fs.existsSync(path.dirname(dir) + "/x")).toBe(false);
  });
  it("is cut off when it is too much, isn't files, or stops early", async () => {
    const dir = into();
    await expect(take(dir, ["9 a\0"], { bytes: 8 })).rejects.toThrow("over");
    await expect(take(dir, ["0 b\x000 c\x000 d\0end\0"], { files: 2 })).rejects.toThrow("more than 2");
    await expect(take(dir, ["hello\0"])).rejects.toThrow("isn’t files");
    await expect(take(dir, ["x".repeat(9000)])).rejects.toThrow("isn’t files");
    await expect(take(dir, ["5 e\0ab"])).rejects.toThrow("stopped");
    await expect(take(dir, ["end\0more"])).rejects.toThrow("after its last");
    await expect(take(dir, ["1 a.b\0x1 a.b\0yend\0"])).rejects.toThrow(); // the same name twice
    expect(backLines("suite-0", "out")).toContain("-type f");
  });
  it("never goes over the project's own files, or into a folder that holds them", () => {
    const { dir, laptop } = h.paths();
    fs.symlinkSync(laptop, dir + "/way");
    for (const bad of [laptop, dir, "/", laptop + "/.git/hooks", laptop + "/job.sh", dir + "/way", dir + "/way/.ringmaster"]) expect([bad, outProblem(laptop, bad)]).toEqual([bad, expect.stringContaining("--out")]);
    // new files nobody added yet are the project's too, and so are those of another checkout; past results that git ignores aren't
    const other = dir + "/other";
    h.sh(laptop, "git", "worktree", "add", "-q", "--detach", other);
    fs.writeFileSync(laptop + "/.gitignore", "results/\n");
    for (const d of ["new", "results"]) { fs.mkdirSync(`${laptop}/${d}`); fs.writeFileSync(`${laptop}/${d}/a.txt`, "mine"); }
    for (const bad of [laptop + "/new", other, other + "/job.sh"]) expect([bad, outProblem(laptop, bad)]).toEqual([bad, expect.stringContaining("--out")]);
    for (const fine of [laptop + "/shots", dir + "/shots", laptop + "/results", other + "/shots"]) expect([fine, outProblem(laptop, fine)]).toEqual([fine, ""]);
    // one git can't answer for isn't taken for one outside every repo
    fs.mkdirSync(dir + "/broken"); fs.writeFileSync(dir + "/broken/.git", "gitdir: /nowhere\n");
    expect(outProblem(laptop, dir + "/broken/shots")).toContain("Git can’t say");
  });
  it("never goes into a folder with a repo or installed packages below it, or in one of those", () => {
    const { dir, laptop } = h.paths();
    fs.writeFileSync(laptop + "/.gitignore", "dist/\nnode_modules/\n");
    const all = dir + "/all", made = (d: string) => { fs.mkdirSync(d, { recursive: true }); return d; };
    h.sh(dir, "git", "init", "-q", made(all + "/some/project"));
    h.sh(dir, "git", "init", "-q", "--bare", made(dir + "/bares/one"));
    made(dir + "/packed/app/node_modules"); made(laptop + "/node_modules/x/dist"); made(laptop + "/dist/assets");
    fs.writeFileSync(laptop + "/dist/assets/a.js", "");
    for (const bad of [all, all + "/some", dir + "/bares", dir + "/packed", laptop + "/node_modules", laptop + "/node_modules/x/dist", laptop + "/node_modules/new"]) expect([bad, outProblem(laptop, bad)]).toEqual([bad, expect.stringContaining("own files")]);
    // a build's own folder, which git ignores
    expect(outProblem(laptop, laptop + "/dist")).toBe("");
    if (process.getuid?.()) { fs.chmodSync(made(dir + "/shut/in"), 0); expect(outProblem(laptop, dir + "/shut")).toContain("can’t be looked into"); fs.chmodSync(dir + "/shut/in", 0o755); }
  });
  it("is never written through a link that lies where it goes", () => {
    const { dir } = h.paths(), from = dir + "/from", to = dir + "/to", repo = dir + "/repo", mine = repo + "/a.txt";
    for (const d of [from + "/in", to, repo]) fs.mkdirSync(d, { recursive: true });
    for (const f of [from + "/a.txt", from + "/in/a.txt"]) fs.writeFileSync(f, "theirs");
    fs.writeFileSync(mine, "mine");
    for (const [at, target] of [["/in", repo], ["/a.txt", mine], ["/in", dir + "/gone"]]) {
      fs.symlinkSync(target!, to + at);
      expect(() => land(from, to)).toThrow("is a link in that folder");
      expect([fs.readdirSync(to), fs.readFileSync(mine, "utf8"), fs.existsSync(dir + "/gone")]).toEqual([[at!.slice(1)], "mine", false]);
      fs.rmSync(to + at);
    }
    // nor into a file that is one with another elsewhere
    fs.linkSync(mine, to + "/a.txt");
    land(from, to);
    expect([fs.readFileSync(to + "/a.txt", "utf8"), fs.readFileSync(to + "/in/a.txt", "utf8"), fs.readFileSync(mine, "utf8")]).toEqual(["theirs", "theirs", "mine"]);
  });

  /** A bare Git repo among plain files, whose settings run a command on any git that reads its index; `ran` says so. */
  const planted = (d: string) => {
    const { dir } = h.paths(), ran = () => { const was = fs.existsSync(dir + "/ran"); fs.rmSync(dir + "/ran", { force: true }); return was; };
    fs.mkdirSync(d, { recursive: true }); h.sh(d, "git", "init", "-q", "--bare");
    for (const [k, v] of [["core.worktree", d], ["core.fsmonitor", `touch ${dir}/ran; printf 'token\\0'; :`], ["core.bare", "false"]]) h.sh(d, "git", "config", "-f", d + "/config", k!, v!);
    h.sh(d, "git", "update-index", "--fsmonitor");
    ran(); h.sh(d, "git", "ls-files"); expect(ran()).toBe(true); // a live one
    return ran;
  };
  it("runs nothing when a folder that came back before is a Git repo, or is in one", () => {
    const { dir, laptop } = h.paths();
    fs.writeFileSync(laptop + "/.gitignore", "results/\n");
    for (const d of [dir + "/shots", laptop + "/results/a"]) {
      const ran = planted(d);
      fs.mkdirSync(d + "/in");
      for (const p of [d, d + "/in", d + "/new/er"]) expect([p, outProblem(laptop, p), ran()]).toEqual([p, expect.stringContaining("bare Git repo"), false]);
    }
    // a checkout whose own settings name a command: git looks there, and doesn't run it
    const own = dir + "/own"; h.sh(dir, "git", "init", "-q", own); fs.writeFileSync(own + "/a", "");
    h.sh(own, "git", "config", "core.fsmonitor", `touch ${dir}/ran; printf 'token\\0'; :`); h.sh(own, "git", "update-index", "--fsmonitor");
    fs.rmSync(dir + "/ran", { force: true });
    expect([outProblem(laptop, own), outProblem(laptop, own + "/shots"), fs.existsSync(dir + "/ran")]).toEqual([expect.stringContaining("own files"), "", false]);
  });
  it("is never a Git repo, whether its files come at once or over two jobs", async () => {
    const { dir } = h.paths(), src = dir + "/src", ran = planted(src);
    const sent = (d: string, at = ""): [string, string][] => fs.readdirSync(d, { withFileTypes: true }).flatMap((f) => f.isDirectory() ? sent(`${d}/${f.name}`, `${at}${f.name}/`) : [[at + f.name, `${d}/${f.name}`]]);
    const all = [...sent(src), ...["objects/x", "refs/x"].map((n): [string, string] => [n, src + "/HEAD"])].filter(([n]) => !n.startsWith("hooks/"));
    expect(all.map(([n]) => n)).toEqual(expect.arrayContaining(["HEAD", "config", "index", "objects/x", "refs/x"]));
    fs.writeFileSync(src + "/config", fs.readFileSync(src + "/config", "utf8").replace(`worktree = ${src}`, "worktree = ."));
    const parts = (l: [string, string][], pre: string) => [...l.flatMap(([n, f]) => [`${fs.statSync(f).size} ${pre}${n}\0`, fs.readFileSync(f)]), "end\0"];
    for (const pre of ["", "a/b/"]) for (const jobs of [[all], [all.filter(([n]) => n === "HEAD"), all.filter(([n]) => n !== "HEAD")], [all.filter(([n]) => n !== "HEAD"), all.filter(([n]) => n === "HEAD")]]) {
      const out = fs.mkdtempSync(dir + "/out-");
      for (const j of jobs) { const got = fs.mkdtempSync(dir + "/got-"); await take(got, parts(j, pre)); fs.cpSync(got, out, { recursive: true }); }
      expect(fs.existsSync(`${out}/${pre}config`)).toBe(true);
      expect(spawnSync("git", ["-C", `${out}/${pre}`, "ls-files"], { encoding: "utf8" }).stderr).toContain("not a git repository");
      expect(ran()).toBe(false);
    }
  });
});

describe("the kinds a computer takes", () => {
  const h = heavyE2E();
  it("come from its settings, and none before its trial", () => {
    const { dir } = h.paths(), c = { id: "n1", name: "workshop" };
    expect(noPlace(c, "suite", dir)).toContain("trial");
    fs.writeFileSync(dir + "/settings.json", JSON.stringify({ n1: { kinds: { suite: 2.9, build: -1, capture: "x" } } }));
    expect(kindsOf("n1", dir)).toEqual({ suite: 2, build: 0, capture: 0 });
    expect([noPlace(c, "suite", dir), noPlace(c, "repeat", dir)]).toEqual(["", ""]);
    for (const k of ["build", "capture", "bench", "ios"]) expect([k, noPlace(c, k, dir)]).toEqual([k, expect.stringMatching(/./)]);
  });
});

describe("how many at once", () => {
  const h = heavyE2E(), OK = { suite: { ok: true }, build: { ok: true }, capture: { ok: true } };
  it("starts from its threads and memory, within what it can run", () => {
    expect(startWith({ threads: 32, memory: 64 })).toEqual({ suite: 3, build: 2, capture: 4 });
    expect(startWith({ threads: 4, memory: 4 })).toEqual({ suite: 1, build: 1, capture: 1 });
    expect(startWith({ threads: 32, memory: 16 })).toEqual({ suite: 2, build: 2, capture: 2 });
    for (const threads of [1, 8, 12, 24, 32, 64, 96, 256]) expect(Object.values(startWith({ threads, memory: 999 })).reduce((a, b) => a + b)).toBeLessThanOrEqual(mostAtOnce(threads));
  });
  it("is the designer's to change, after its trial and up to what it can run", () => {
    const { dir } = h.paths(), some = { suite: 1, build: 1, capture: 1 };
    expect(saveKinds("n1", some, dir)).toContain("trial");
    saveTrial("n1", { at: "x", threads: 12, memory: 32, kinds: { ...OK, capture: { ok: false, why: "no" } } }, dir);
    expect(saveKinds("n1", { suite: 2, build: 0, capture: 0 }, dir)).toBe("");
    expect(wantedOf("n1", dir)).toEqual({ suite: 2, build: 0, capture: 0 });
    // a kind that doesn't work there takes no place, and gets no jobs whatever is wanted
    expect(saveKinds("n1", { suite: 2, build: 2, capture: 3 }, dir)).toBe("");
    expect(kindsOf("n1", dir)).toEqual({ suite: 2, build: 2, capture: 0 });
    expect(saveKinds("n1", { suite: 3, build: 2, capture: 0 }, dir)).toBe("It can run 4 jobs at once, all kinds together");
    for (const bad of [null, {}, { suite: 1 }, { ...some, suite: 9 }, { ...some, suite: -1 }, { ...some, suite: 1.5 }, { ...some, suite: "1" }]) expect([bad, saveKinds("n1", bad as any, dir)]).toEqual([bad, "That isn’t a number of jobs"]);
    expect(kindsOf("n1", dir)).toEqual({ suite: 2, build: 2, capture: 0 });
    // the kind works again, which makes them more than it can run: back to what it starts with
    saveTrial("n1", { at: "y", threads: 12, memory: 32, kinds: OK }, dir);
    expect(wantedOf("n1", dir)).toEqual({ suite: 1, build: 1, capture: 1 });
    // otherwise a later trial leaves the numbers alone
    expect(saveKinds("n1", { suite: 1, build: 2, capture: 1 }, dir)).toBe("");
    saveTrial("n1", { at: "z", threads: 12, memory: 32, kinds: OK }, dir);
    expect(wantedOf("n1", dir)).toEqual({ suite: 1, build: 2, capture: 1 });
  });
});

describe("an added computer in Settings", () => {
  const h = heavyE2E(), OK = { suite: { ok: true }, build: { ok: true }, capture: { ok: true } };
  const list = async (over: object = {}, { cards = [] as object[], trying = false, reach = async () => "yes" as string } = {}) => {
    const { dir, laptop } = h.paths();
    const [c] = await added([{ ok: true, id: "n1", name: "workshop", system: "Linux", address: "100.64.0.9", projects: [{ name: "proj", root: laptop }], ...over }] as any, { reach, trying: () => trying, cards, dir } as any);
    return c as any;
  };
  const checked = (state: string, why = "") => fs.writeFileSync(h.paths().dir + "/checks.json", JSON.stringify({ n1: { at: "x", state, why } }));
  it("says where it stands, and why when a check failed", async () => {
    const { dir } = h.paths();
    expect(await list()).toEqual({ id: "n1", name: "workshop", state: "unchecked", jobs: [], projects: ["proj"] });
    expect((await list({}, { trying: true })).state).toBe("trying");
    expect((await list({ ok: false })).state).toBe("unapproved");
    expect((await list({ system: "macOS" }, { trying: true })).state).toBe("unused");
    saveTrial("n1", { at: "x", threads: 24, memory: 64, kinds: OK }, dir);
    checked("ok");
    expect(await list()).toMatchObject({ state: "ready", trial: { threads: 24, memory: 64, kinds: OK }, kinds: { suite: 2, build: 2, capture: 3 }, most: 8 });
    expect((await list({}, { reach: async () => "off" })).state).toBe("off");
    expect((await list({}, { reach: async () => "no" })).state).toBe("unreachable");
    checked("failed", "its firewall rules are gone");
    expect(await list()).toMatchObject({ state: "failed", why: "its firewall rules are gone" });
    // one that was only off when it was last asked isn't at fault
    checked("off", "it doesn’t answer");
    expect((await list()).state).toBe("ready");
    checked("ok");
    saveTrial("n1", { at: "x", threads: 24, memory: 64, kinds: Object.fromEntries(Object.keys(OK).map((k) => [k, { ok: false, why: "no" }])) } as any, dir);
    expect(await list()).toMatchObject({ state: "failed", why: expect.stringContaining("any of the jobs") });
  });
  it("lists its own jobs, with their project", async () => {
    const { dir, laptop } = h.paths(), since = new Date().toISOString();
    saveTrial("n1", { at: "x", threads: 24, memory: 64, kinds: OK }, dir);
    const card = (o: object) => ({ pid: process.pid, machine: "n1", kind: "suite", since, tree: laptop, label: "t1", state: "running", ...o });
    const c = await list({}, { cards: [card({ state: "waiting", label: "t2" }), card({}), card({ machine: "pc", label: "t3" })], reach: async () => { throw new Error("connected"); } });
    expect(c.state).toBe("busy");
    expect(c.jobs).toEqual([{ line: expect.stringContaining("t1"), project: "proj" }, { line: expect.stringContaining("t2"), project: "proj" }]);
  });
  it("is tried out by one program at a time, which a new approval starts over", async () => {
    const log = h.paths().dir + "/trials", lines = () => { try { return fs.readFileSync(log, "utf8").trim().split("\n"); } catch { return []; } };
    const t = trials({ command: [process.execPath, "-e", `require("fs").appendFileSync(${JSON.stringify(log)}, process.argv.slice(1).join(" ") + "\\n"); process.stdin.resume()`, "--"] });
    try {
      t.start("n1"); t.start("n1");
      await expect.poll(lines, { timeout: 5000 }).toEqual(["n1"]);
      expect([t.trying("n1"), t.trying("n2")]).toEqual([true, false]);
      t.start("n1", { fresh: true });
      await expect.poll(lines, { timeout: 5000 }).toEqual(["n1", "n1 --new"]);
      expect(t.trying("n1")).toBe(true);
    } finally { t.close(); }
    expect(t.trying("n1")).toBe(false);
    const quick = trials({ command: [process.execPath, "-e", "", "--"] });
    quick.start("n1");
    await expect.poll(() => quick.trying("n1"), { timeout: 5000 }).toBe(false);
  });
});

it("the board calls a job there by that computer's name", () => {
  const job = { pid: 1, tree: "/x/eng1", label: "t1", kind: "suite", machine: "nWorkshop1", on: "workshop", state: "running", since: "2026-01-01T00:00:00Z" };
  expect(heldSlots([job])[0]).toMatchObject({ on: "workshop" });
  expect(longSlots([job])[0].title).toContain("has held a slot on workshop");
});
