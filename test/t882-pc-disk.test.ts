// T882, the PC's side: a slot's checkout borrows the bare repo's objects, history is packed at a job's end, a job says
// the PC's free space and warns under 50 GB, and what it left in /tmp goes with it. End to end through `ringmaster
// heavy`, with ssh stubbed (helpers/heavy-e2e.ts); HEAVY_TMP stands in for the PC's /tmp.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { PC_FREE_MARK, diskLines, dropOutLines, remoteScript } from "../core/heavy.mjs";
import { heavyE2E } from "./helpers/heavy-e2e";

describe("the PC's disk (T882)", () => {
  const h = heavyE2E();
  let dir: string, laptop: string, home: string, bare: string, tmp: string;
  beforeEach(() => { ({ dir, laptop, home } = h.paths()); bare = home + "/proj.git"; tmp = dir + "/pc-tmp"; });
  const { sh, heavy, heavyAsync, wait } = h;
  const git = (cwd: string, ...a: string[]) => sh(cwd, "git", "-c", "user.email=t@t", "-c", "user.name=t", ...a).trim();
  const run = (extra: Record<string, string> = {}, ...cmd: string[]) => heavy(["t", "--kind", "suite", "--on", "pc", ...(cmd.length ? cmd : ["true"])], extra);
  const until = async (f: () => boolean, ms = 15_000) => { const t = Date.now() + ms; while (!f()) { if (Date.now() > t) throw new Error("timed out"); await wait(50); } };
  /** The PC's free space, as df says it there. */
  const free = (gb: number) => fs.writeFileSync(dir + "/pc-bin/df", `#!/bin/sh\necho "Filesystem 1024-blocks Used Available Capacity Mounted on"\necho "/dev/x 2000000000 1 ${gb * 1048576} 1% /"\n`, { mode: 0o755 });
  /** What a checkout holds itself: objects in packs, loose, packs, and the repos it borrows from. */
  const own = (c: string) => {
    const o = Object.fromEntries(git(c, "count-objects", "-v").split("\n").map((l) => l.split(": ")));
    let alt = ""; try { alt = fs.readFileSync(c + "/.git/objects/info/alternates", "utf8").trim(); } catch {}
    return { objects: Number(o["in-pack"]) + Number(o.count), packs: Number(o.packs), alt };
  };
  const old = (p: string) => execFileSync("touch", ["-d", "2 days ago", p]);
  const commit = (text: string) => { fs.writeFileSync(laptop + "/big.txt", text); git(laptop, "add", "-A"); git(laptop, "commit", "-qm", text.slice(0, 20)); };
  const bells = () => { try { return fs.readFileSync(dir + "/state/bell.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } };

  it("a new slot's checkout keeps no copy of the bare repo's objects", () => {
    fs.rmSync(home + "/proj", { recursive: true });
    const r = run();
    expect(r.code, r.err).toBe(0);
    expect(own(home + "/proj")).toEqual({ objects: 0, packs: 0, alt: bare + "/objects" });
    expect(git(home + "/proj", "rev-parse", "HEAD")).toBe(git(bare, "rev-parse", "refs/keep/proj/HEAD"));
  });

  it("an existing checkout with its own copy borrows and shrinks after its first job, its own refs kept", () => {
    git(laptop, "push", "-q", bare, "HEAD:refs/heads/run");
    git(home + "/proj", "fetch", "-q", bare, "run");
    git(home + "/proj", "checkout", "-q", "--detach", "FETCH_HEAD");
    // a commit only the checkout has
    fs.writeFileSync(home + "/proj/study.txt", "only here\n");
    git(home + "/proj", "add", "study.txt"); git(home + "/proj", "commit", "-qm", "study");
    const study = git(home + "/proj", "rev-parse", "HEAD");
    git(home + "/proj", "update-ref", "refs/study/one", study);
    expect(own(home + "/proj").objects).toBeGreaterThan(3);
    const r = run();
    expect(r.code, r.err).toBe(0);
    expect(r.err).toContain("packed ~/proj in");
    expect(own(home + "/proj")).toMatchObject({ objects: 0, alt: bare + "/objects" });
    expect(git(home + "/proj", "show", "refs/study/one:study.txt")).toBe("only here");
    expect(git(bare, "rev-parse", "refs/keep/proj/study/one")).toBe(study);
    // the second job has nothing to pack
    expect(run().err).not.toContain("packed ~/proj");
  });

  it("two jobs in a row: the second's fetch writes nothing into the checkout, for its first job or its tenth", () => {
    // read inside the job, before the packing at its end could hide what the fetch wrote
    const wrote = () => { const r = run({}, "bash", "-c", "git log -1 --format=%s; git count-objects -v | tr '\\n' ' '"); expect(r.code).toBe(0); return r.out; };
    commit("one " + "x".repeat(200_000)); wrote();
    commit("two " + "y".repeat(200_000));
    const second = wrote();
    expect(second).toContain("two");
    expect(second).toMatch(/^count: 0 size: 0 in-pack: 0 packs: 0 /m);
    // an unrelated history (another branch's slot use) borrows the same way
    git(laptop, "checkout", "-q", "--orphan", "other"); commit("three " + "z".repeat(200_000));
    expect(wrote()).toMatch(/^count: 0 size: 0 in-pack: 0 packs: 0 /m);
  }, 60_000);

  it("the bare repo prunes nothing a checkout still has checked out, and the next job runs", () => {
    commit("first");
    expect(run().code).toBe(0);
    const was = git(home + "/proj", "rev-parse", "HEAD");
    // the slot's branch moves on to unrelated history, and the bare repo is pruned to the bone
    git(laptop, "checkout", "-q", "--orphan", "other"); commit("second");
    git(laptop, "push", "-q", "-f", bare, "HEAD:refs/heads/run");
    git(bare, "gc", "-q", "--prune=now");
    expect(git(home + "/proj", "rev-parse", "HEAD")).toBe(was);
    expect(git(home + "/proj", "show", "HEAD:big.txt")).toBe("first");
    expect(git(home + "/proj", "fsck", "--connectivity-only")).not.toMatch(/missing|broken/);
    const r = run({}, "cat", "big.txt");
    expect([r.code, r.out]).toEqual([0, expect.stringContaining("second")]);
    // the one before is let go
    git(bare, "gc", "-q", "--prune=now");
    expect(() => git(bare, "cat-file", "-e", was)).toThrow();
  });

  it("a lock left on the kept ref stops no job", () => {
    expect(run().code).toBe(0);
    fs.mkdirSync(bare + "/refs/keep/proj", { recursive: true }); fs.writeFileSync(bare + "/refs/keep/proj/HEAD.lock", "");
    const r = run({}, "echo", "ran");
    expect([r.code, r.out, r.err]).toEqual([0, expect.stringContaining("ran"), expect.stringContaining("couldn't note ~/proj's commit")]);
  });

  it("packs a checkout past its pack count at the job's end, and the bare repo behind a stale gc.log", async () => {
    expect(run().code).toBe(0);
    for (let i = 0; i < 21; i++) {
      const blob = execFileSync("git", ["-C", home + "/proj", "hash-object", "-w", "--stdin"], { input: `b${i}`, encoding: "utf8" }).trim();
      execFileSync("git", ["-C", home + "/proj", "pack-objects", "-q", home + "/proj/.git/objects/pack/pack"], { input: blob + "\n", stdio: ["pipe", "ignore", "pipe"] });
    }
    expect(own(home + "/proj").packs).toBe(21);
    // git's own gc won't run while this is there
    fs.writeFileSync(bare + "/gc.log", "warning: There are too many unreachable loose objects; run 'git prune' to remove them.\n");
    const lost = execFileSync("git", ["-C", bare, "hash-object", "-w", "--stdin"], { input: "nobody's", encoding: "utf8" }).trim();
    const lostFile = `${bare}/objects/${lost.slice(0, 2)}/${lost.slice(2)}`;
    old(lostFile);
    const r = run();
    expect(r.err).toMatch(/packed ~\/proj in \d+ s \(21 packs/);
    expect(own(home + "/proj").packs).toBe(0);
    await until(() => !fs.existsSync(lostFile) && !fs.existsSync(bare + "/gc.log"));
    expect(git(bare, "rev-parse", "refs/keep/proj/HEAD")).toBe(git(home + "/proj", "rev-parse", "HEAD"));
  });

  it("says the free space at every job, warns under 50 GB, and rings the PM once per low spell", () => {
    free(200);
    const ok = run();
    expect(ok.err).toContain(`${PC_FREE_MARK} 200 GB`);
    expect([ok.err.includes("warning: the pc had only"), bells().length]).toEqual([false, 0]);
    free(42);
    const low = run();
    expect([low.code, low.err]).toEqual([0, expect.stringContaining("warning: the pc had only 42 GB free")]);
    expect(run().err).toContain("warning: the pc had only 42 GB");
    // before the command, not after it
    const long = run({}, "bash", "-c", `for i in $(seq 100); do [ -s ${dir}/state/bell.jsonl ] && break; sleep 0.05; done; sleep 0.2; echo the-command-ends >&2`).err;
    expect(long.indexOf("warning: the pc had only")).toBeLessThan(long.indexOf("the-command-ends"));
    // 55 GB is between the two marks: the spell goes on
    free(55); run(); free(45); run();
    expect(bells().map((b) => [b.id, b.text.split(" (")[0]])).toEqual([["PC-low", "alarm: the PC has 42 GB of disk left"]]);
    free(80); run(); free(30); run();
    expect(bells().map((b) => /has (\d+)/.exec(b.text)![1])).toEqual(["42", "30"]);
    const times = fs.readFileSync(dir + "/state/heavy-times.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(times.map((t) => t.freeGb)).toEqual([200, 42, 42, 42, 55, 45, 80, 30]);
  }, 120_000);

  it("under 10 GB packs every checkout of the project first, but none a job is using, and still runs", async () => {
    for (const c of ["proj", "proj-1"]) {
      git(laptop, "push", "-q", "-f", bare, "HEAD:refs/heads/x");
      git(`${home}/${c}`, "fetch", "-q", bare, "x"); git(`${home}/${c}`, "checkout", "-q", "--detach", "FETCH_HEAD");
    }
    git(home, "clone", "-q", "--no-hardlinks", "proj-1", "proj-2"); git(home + "/proj-2", "remote", "set-url", "origin", bare);
    git(home, "clone", "-q", "--no-hardlinks", "proj-1", "proj-7"); // someone's own repo, named like a slot's
    fs.symlinkSync(home + "/proj-7", home + "/proj-8");
    git(home, "clone", "-q", "--no-hardlinks", "proj-1", "proj-notes"); // not a slot's
    free(4);
    // a job of an older harness in proj-2: it holds no lock there, its processes are in the folder
    const c = spawn("sleep", ["60"], { cwd: home + "/proj-2", stdio: "ignore" });
    try {
      await wait(100);
      const r = run();
      expect([r.code, r.err]).toEqual([0, expect.stringContaining("under 10 GB: packing this project's checkouts")]);
      expect(r.err.indexOf("packed ~/proj-1 in")).toBeLessThan(r.err.indexOf("starting the job"));
      expect(own(home + "/proj-1").objects).toBe(0);
      expect(["proj-2", "proj-notes", "proj-7"].map((c) => own(`${home}/${c}`).alt)).toEqual(["", "", ""]);
      expect(own(home + "/proj-2").objects).toBeGreaterThan(0);
    } finally { c.kill(); }
  });

  it("a checkout counts as idle only when the machine's processes can be listed", () => {
    fs.mkdirSync(home + "/c");
    const idle = (more = "") => spawnSync("bash", ["-c", [...diskLines({ dir: "p", r: "p" }), more, 'idle "$HOME/c" && echo idle || echo no'].join("\n")], { cwd: home, env: { PATH: process.env.PATH!, HOME: home }, encoding: "utf8" }).stdout.trim();
    expect([idle(), idle("find() { return 1; }"), idle('( cd "$HOME/c"; exec sleep 5 ) >/dev/null 2>&1 & sleep 0.3')]).toEqual(["idle", "no", "no"]);
  });

  it("a job waits for its checkout while it is being packed", async () => {
    expect(run().code).toBe(0);
    const c = spawn("flock", [home + "/proj/.git/heavy-use", "sleep", "3"], { stdio: "ignore" });
    await wait(200);
    const r = run();
    c.kill();
    expect([r.code, r.err]).toEqual([0, expect.stringContaining("this checkout is being packed")]);
  });

  it("a job's temp files go when it ends, fails or is stopped", async () => {
    const make = "f=$(mktemp); d=$(mktemp -d); touch $d/a; chmod 400 $HOME/linked; ln $HOME/linked $d/b; chmod 500 $d; echo tmp=$TMPDIR; node -e 'console.log(\"node=\"+require(\"os\").tmpdir())'";
    fs.writeFileSync(home + "/linked", "x");
    const r = run({}, "bash", "-c", make + "; exit 3");
    expect(r.code).toBe(3);
    expect(fs.statSync(home + "/linked").mode & 0o777).toBe(0o400); // a file elsewhere keeps its permissions
    const at = /tmp=(.*)/.exec(r.out)![1];
    expect(at).toMatch(new RegExp(`^${tmp}/rmh-\\d+-\\w{6}$`));
    expect(r.out).toContain("node=" + at);
    expect(fs.readdirSync(tmp)).toEqual([]);
    // stopped at the laptop
    const j = heavyAsync(["t", "--kind", "suite", "--on", "pc", "bash", "-c", `mktemp; touch ${dir}/going; exec sleep 60`]);
    await until(() => fs.existsSync(dir + "/going"));
    expect(fs.readdirSync(tmp).length).toBe(1);
    const pid = execFileSync("pgrep", ["-f", `heavy.mjs.*${dir}/going`], { encoding: "utf8" }).trim().split("\n").map(Number);
    for (const p of pid) try { process.kill(p, "SIGTERM"); } catch {}
    expect((await j).code).not.toBe(0);
    await until(() => fs.readdirSync(tmp).length === 0);
  }, 60_000);

  it("an output folder in the PC's /tmp goes once its files are back", () => {
    // the stub's two sides are one machine, so the laptop keeps its copy elsewhere (HEAVY_OUT_LOCAL)
    const out = fs.mkdtempSync("/tmp/t882out-");
    try {
      const r = heavy(["t", "--kind", "suite", "--on", "pc", "--out", out, "bash", "-c", 'echo made > "$HEAVY_OUT/a.txt"; exit 3'], { HEAVY_OUT_LOCAL: laptop + "/back", HEAVY_RSYNC: rsync() });
      expect([r.code, r.err]).toEqual([3, expect.not.stringContaining("couldn't bring back")]);
      expect(fs.readFileSync(laptop + "/back/a.txt", "utf8")).toBe("made\n");
      expect(fs.existsSync(out)).toBe(false);
      // a fetch that failed leaves the files there
      const bad = heavy(["t", "--kind", "suite", "--on", "pc", "--out", out, "bash", "-c", 'echo made > "$HEAVY_OUT/a.txt"'], { HEAVY_OUT_LOCAL: laptop + "/back2", HEAVY_RSYNC: "false" });
      expect(bad.err).toContain("couldn't bring back");
      expect(fs.readFileSync(out + "/a.txt", "utf8")).toBe("made\n");
      // one that never got as far as making the folder (its checkout fails) leaves what was there
      fs.mkdirSync(home + "/proj-x"); fs.renameSync(home + "/proj/.git", home + "/proj-x/.git"); fs.writeFileSync(home + "/proj/.git", "gitdir: /nonexistent\n");
      const none = heavy(["t", "--kind", "suite", "--on", "pc", "--out", out, "true"], { HEAVY_OUT_LOCAL: laptop + "/back3", HEAVY_RSYNC: rsync() });
      expect(none.code).not.toBe(0);
      expect(fs.readFileSync(out + "/a.txt", "utf8")).toBe("made\n");
    } finally { fs.rmSync(out, { recursive: true, force: true }); }
  });

  it("a PC whose locks are in a folder of its own keeps the notes there", () => {
    const out = fs.mkdtempSync("/tmp/t882out-");
    fs.rmSync(home + "/.heavy-slots", { recursive: true, force: true });
    fs.writeFileSync(dir + "/machine.json", JSON.stringify({ pc: "pc-host", pcLockDir: "my locks" }));
    try {
      const r = heavy(["t", "--kind", "suite", "--on", "pc", "--out", out, "bash", "-c", 'echo made > "$HEAVY_OUT/a.txt"'], { HEAVY_OUT_LOCAL: laptop + "/back", HEAVY_RSYNC: rsync() });
      expect(r.code, r.err).toBe(0);
      expect(fs.readFileSync(laptop + "/back/a.txt", "utf8")).toBe("made\n");
      expect(fs.existsSync(out)).toBe(false);
      expect(fs.readdirSync(home + "/my locks").some((f) => f.startsWith("out-"))).toBe(true);
      expect(fs.existsSync(home + "/.heavy-slots")).toBe(false);
    } finally { fs.rmSync(out, { recursive: true, force: true }); }
  });

  it("an output folder goes when its job is stopped, and only by the job that made it", async () => {
    const out = fs.mkdtempSync("/tmp/t882out-");
    try {
      const j = heavyAsync(["t", "--kind", "suite", "--on", "pc", "--out", out, "bash", "-c", `echo half > "$HEAVY_OUT/a.txt"; touch ${dir}/going; exec sleep 60`], { HEAVY_OUT_LOCAL: laptop + "/back", HEAVY_RSYNC: rsync() });
      await until(() => fs.existsSync(dir + "/going"));
      for (const p of execFileSync("pgrep", ["-f", `heavy.mjs.*${dir}/going`], { encoding: "utf8" }).trim().split("\n").map(Number)) try { process.kill(p, "SIGTERM"); } catch {}
      expect((await j).code).not.toBe(0);
      expect(fs.existsSync(out)).toBe(false);
      // a later job has made the same folder its own: the first one's clean-up leaves it
      const made = heavy(["t", "--kind", "suite", "--on", "pc", "--out", out, "bash", "-c", 'echo made > "$HEAVY_OUT/a.txt"'], { HEAVY_OUT_LOCAL: laptop + "/back", HEAVY_RSYNC: "false" });
      expect(made.code).toBe(0);
      const drop = (owner: string) => spawnSync("bash", ["-c", dropOutLines({ remote: out, owner })], { env: { ...process.env, HOME: home } });
      drop("another-job");
      expect(fs.existsSync(out + "/a.txt")).toBe(true);
      const note = fs.readdirSync(home + "/.heavy-slots").filter((f) => f.startsWith("out-"));
      expect(note.length).toBe(1);
      const owner = fs.readFileSync(`${home}/.heavy-slots/${note[0]}`, "utf8").split(" ")[0];
      // another folder put in its place, or a link to one, isn't the one that job made
      fs.renameSync(out, out + "-made"); fs.mkdirSync(out); fs.writeFileSync(out + "/other", "x");
      drop(owner);
      expect(fs.existsSync(out + "/other")).toBe(true);
      fs.rmSync(out, { recursive: true }); fs.symlinkSync(out + "-made", out);
      drop(owner);
      expect(fs.existsSync(out + "-made/a.txt")).toBe(true);
      fs.rmSync(out); fs.renameSync(out + "-made", out);
      drop(owner);
      expect(fs.existsSync(out)).toBe(false);
    } finally { for (const p of [out, out + "-made"]) fs.rmSync(p, { recursive: true, force: true }); }
  }, 60_000);

  it("an output folder a link on its way leads out of /tmp stays", () => {
    const at = fs.mkdtempSync("/tmp/t882out-%i"), far = fs.mkdtempSync(path.join(fs.existsSync("/dev/shm") ? "/dev/shm" : process.env.HOME!, "t882far-"));
    try {
      fs.symlinkSync(far, at + "/link"); fs.mkdirSync(far + "/shots"); fs.writeFileSync(far + "/shots/before.txt", "x");
      const r = heavy(["t", "--kind", "suite", "--on", "pc", "--out", at + "/link/shots", "bash", "-c", 'echo made > "$HEAVY_OUT/a.txt"'], { HEAVY_OUT_LOCAL: laptop + "/back", HEAVY_RSYNC: rsync() });
      expect([r.code, fs.readFileSync(laptop + "/back/a.txt", "utf8")]).toEqual([0, "made\n"]);
      expect(fs.readdirSync(far + "/shots").sort()).toEqual(["a.txt", "before.txt"]); // nor emptied at the job's start
      // a % in the name is only a character of it
      expect(heavy(["t", "--kind", "suite", "--on", "pc", "--out", at + "/%n-shots", "bash", "-c", 'echo made > "$HEAVY_OUT/a.txt"'], { HEAVY_OUT_LOCAL: laptop + "/back", HEAVY_RSYNC: rsync() }).code).toBe(0);
      expect(fs.readdirSync(at)).toEqual(["link"]);
    } finally { for (const p of [at, far]) fs.rmSync(p, { recursive: true, force: true }); }
  });

  it("a folder at the checkout's path that isn't a clone of the bare repo keeps its objects and settings", () => {
    expect(run().code).toBe(0);
    const c = home + "/proj";
    git(c, "repack", "-adq"); fs.rmSync(c + "/.git/objects/info/alternates"); fs.rmSync(c + "/.git/heavy-packed", { force: true });
    git(c, "config", "remote.origin.url", home + "/other.git"); git(c, "config", "gc.auto", "7");
    const logs = git(c, "reflog").split("\n").length;
    const r = run();
    expect([r.code, r.err]).toEqual([0, expect.stringContaining("isn't a plain clone of ~/proj.git")]);
    expect(r.err).not.toContain("packed ~/proj");
    expect([own(c).alt, git(c, "config", "gc.auto"), fs.existsSync(c + "/.git/heavy-packed")]).toEqual(["", "7", false]);
    expect(git(c, "reflog").split("\n").length).toBeGreaterThanOrEqual(logs);
    // the right origin, but its objects are another folder's
    git(c, "config", "remote.origin.url", bare); fs.renameSync(c + "/.git/objects", dir + "/objects"); fs.symlinkSync(dir + "/objects", c + "/.git/objects");
    expect(run().err).toContain("isn't a plain clone of ~/proj.git");
    expect([own(c).alt, git(c, "config", "gc.auto")]).toEqual(["", "7"]);
  });
  /** rsync without its ssh: "<host>:<path>" read as the path. */
  const rsync = () => {
    fs.writeFileSync(dir + "/rsync", '#!/usr/bin/env bash\na=(); while [ $# -gt 0 ]; do case "$1" in -e) shift 2;; *) a+=("${1#pc-host:}"); shift;; esac; done; exec rsync "${a[@]}"\n', { mode: 0o755 });
    return dir + "/rsync";
  };

  it("the sweep at a job's start takes the harness's own leftovers over a day old, by name, and nothing else", async () => {
    const mk = (p: string, stale = true) => { fs.mkdirSync(`${tmp}/${p}`, { recursive: true }); fs.writeFileSync(`${tmp}/${p}/f`, "x"); if (stale) { old(`${tmp}/${p}/f`); old(`${tmp}/${p}`); } };
    const goes = ["rmh-999999999-abc123", "ringmaster-test-aB3dE9", "ringmaster-t245-ask-aB3dE9"];
    const stays = [`rmh-${process.pid}-abc123`, "heavy-test-aB3dE9", "t406c-aB3dE9", "ringmaster-test-half00", "ringmaster-test-used00", "ringmaster/proj/eng1/cap", "rel-aB3dE9", "tmp-aB3dE9", "playwright-aB3dE9", "org.chromium.Chromium.aB3dE9", "t848-build-1349326", "systemd-private-x", "ringmaster/another/eng1/cap"];
    for (const p of [...goes, ...stays]) mk(p);
    mk("ringmaster-test-zzzzzz", false);
    mk("ringmaster-test-shut00/in"); fs.chmodSync(`${tmp}/ringmaster-test-shut00/in`, 0); old(`${tmp}/ringmaster-test-shut00`); // can't be looked through
    fs.writeFileSync(`${tmp}/ringmaster-test-half00/f`, "x"); // written to lately, though the folder's own time is old
    const c = spawn("sleep", ["60"], { cwd: `${tmp}/ringmaster-test-used00`, stdio: "ignore" });
    try {
      await wait(100);
      expect(run().code).toBe(0);
      await until(() => goes.every((p) => !fs.existsSync(`${tmp}/${p}`)));
      await wait(300);
      expect([...stays, "ringmaster-test-zzzzzz", "ringmaster-test-shut00/in"].filter((p) => !fs.existsSync(`${tmp}/${p}`))).toEqual([]);
    } finally { c.kill(); fs.chmodSync(`${tmp}/ringmaster-test-shut00/in`, 0o755); }
  });

  it("the sweep goes by a folder's own name: one inside a running job's folder goes, a running job's own there stays (T890)", async () => {
    const at = `${tmp}/rmh-${process.pid}-abc123`;
    const goes = ["rmh-999999999-abc123", "ringmaster-test-aB3dE9"], stays = [`rmh-${process.pid}-def456`];
    for (const p of [...goes, ...stays]) { fs.mkdirSync(`${at}/${p}`, { recursive: true }); old(`${at}/${p}`); }
    expect(run({ HEAVY_TMP: at }).code).toBe(0);
    await until(() => goes.every((p) => !fs.existsSync(`${at}/${p}`)));
    await wait(300);
    expect(stays.filter((p) => !fs.existsSync(`${at}/${p}`))).toEqual([]);
  });

  it("under the test runner the sweep never touches the real /tmp, only a test's stand-in", () => {
    // its sweep replaced by a word, so this test can't delete anything itself
    const swept = (HEAVY_TMP: string, VITEST = "") => spawnSync("bash", ["-c", [...diskLines({ dir: "p", r: "p" }), "beside() { echo swept; }", "tidytmp"].join("\n")],
      { env: { PATH: process.env.PATH!, HOME: home, HEAVY_TMP, VITEST }, encoding: "utf8" }).stdout.trim();
    fs.symlinkSync("/tmp", dir + "/also-tmp");
    expect([swept(""), swept("/tmp"), swept("/tmp/"), swept(dir + "/also-tmp"), swept("", "true"), swept(tmp)]).toEqual(["", "", "", "", "", "swept"]);
    // a script made outside the tests but run under them stops too; a real one sweeps
    const real = execFileSync("node", ["--input-type=module", "-e", `const m = await import(${JSON.stringify(path.resolve(__dirname, "../core/heavy.mjs"))}); console.log(m.diskLines({ dir: "p", r: "p" }).join("\\n"));`], { encoding: "utf8", env: { ...process.env, VITEST: "" } });
    const word = (VITEST: string) => spawnSync("bash", ["-c", real + "\nbeside() { echo swept; }\ntidytmp"], { env: { PATH: process.env.PATH!, HOME: home, VITEST }, encoding: "utf8" }).stdout.trim();
    expect([word("true"), word("")]).toEqual(["", "swept"]);
    // and every test has a stand-in unless it sets its own (vitest.config.mjs)
    expect(process.env.HEAVY_TMP).toBe("/nonexistent/ringmaster-test-tmp");
  });

  it("the old members' folders go only by a list, on --go, those to keep copied and checked first", async () => {
    const root = tmp + "/ringmaster", list = dir + "/list.txt", keep = dir + "/keep.txt", save = dir + "/saved";
    const mk = (p: string) => { fs.mkdirSync(`${root}/${p}`, { recursive: true }); fs.writeFileSync(`${root}/${p}/a.png`, p); old(`${root}/${p}/a.png`); old(`${root}/${p}`); };
    for (const p of ["lg/m1/cap", "lg/m1/final", "lg/m2/today", "lg/m2/unlisted", "lg/m3/used"]) mk(p);
    fs.symlinkSync(home, root + "/lg/m3/link"); fs.symlinkSync(root + "/lg/m1", root + "/lg/m4");
    fs.writeFileSync(root + "/lg/m2/today/a.png", "new"); // written since the list: its folder's own time is old
    const write = (...p: string[]) => fs.writeFileSync(list, `# listed ${new Date(Date.now() - 3600_000).toISOString()}\n` + p.map((x) => `1\t${x}\n`).join(""));
    write("lg/m1/cap", "lg/m1/final", "lg/m2/today", "lg/m3/used", "lg/m3/link", "lg/m4/cap", "lg/m5/gone");
    fs.writeFileSync(keep, "lg/m1/final\n");
    const go = (args: string[], extra = {}) => spawnSync("node", [path.resolve(__dirname, "../scripts/pc-old-folders.mjs"), list, ...args], { env: { ...process.env, RINGMASTER_PROJECT: laptop, RINGMASTER_PC: "pc-host", HEAVY_SSH: dir + "/ssh", STUB_HOME: home, HEAVY_TMP: tmp, HEAVY_RSYNC: rsync(), ...extra }, encoding: "utf8" });
    const there = () => ["m1/cap", "m1/final", "m2/today", "m2/unlisted", "m3/used", "m3/link"].filter((p) => fs.lstatSync(`${root}/lg/${p}`, { throwIfNoEntry: false }));
    const before = there();
    fs.symlinkSync("a.png", root + "/lg/m1/final/same.png"); execFileSync("touch", ["-h", "-d", "2 days ago", root + "/lg/m1/final/same.png"]); old(root + "/lg/m1/final");
    const c = spawn("sleep", ["60"], { cwd: root + "/lg/m3/used", stdio: "ignore" });
    try {
      await wait(100);
      const dry = go(["--keep", keep, "--save", save]);
      expect([dry.status, dry.stdout]).toEqual([0, expect.stringContaining("Nothing was copied or removed")]);
      expect(there()).toEqual(before);
      // a copy that fails or doesn't match, or a save folder in /tmp: nothing goes
      expect(go(["--keep", keep, "--save", save, "--go"], { HEAVY_RSYNC: "false" }).stderr).toContain("nothing was removed");
      expect(go(["--keep", keep, "--save", save, "--go"], { HEAVY_RSYNC: "true" }).stderr).toContain("don't match");
      for (const cut of [["--go", "--keep"], ["--go", "--save"], ["--keep", "--save", save, "--go"], ["--keep", keep, "--save", "--go"], ["--go", keep]]) expect(go(cut).stderr).toContain("not understood");
      expect(there()).toEqual(before);
      expect(go(["--keep", keep, "--save", tmp + "/x", "--go"]).stderr).toContain("outside /tmp");
      fs.mkdirSync(tmp + "/in"); fs.symlinkSync(tmp + "/in", dir + "/way-in");
      expect(go(["--keep", keep, "--save", dir + "/way-in/x", "--go"]).stderr).toContain("outside /tmp");
      // a copy with its files right and a link wrong
      fs.writeFileSync(dir + "/rsync-links", `#!/usr/bin/env bash\n${rsync()} "$@" && ln -sfn elsewhere ${save}/lg/m1/final/same.png\n`, { mode: 0o755 });
      expect(go(["--keep", keep, "--save", save, "--go"], { HEAVY_RSYNC: dir + "/rsync-links" }).stderr).toContain("don't match");
      // the root itself a link
      fs.renameSync(root, dir + "/far"); fs.symlinkSync(dir + "/far", root);
      expect(go(["--keep", keep, "--save", save, "--go"]).stderr).toContain("isn't a real folder of this user's");
      fs.rmSync(root); fs.renameSync(dir + "/far", root);
      // one that can't be looked through
      fs.chmodSync(root + "/lg/m1/cap", 0);
      expect(go([]).stdout).toContain("unread: 1");
      fs.chmodSync(root + "/lg/m1/cap", 0o755);
      expect(there()).toEqual(before);
      fs.writeFileSync(dir + "/mine", "mine"); fs.symlinkSync(dir + "/mine", save + "/SHA256SUMS");
      const r = go(["--keep", keep, "--save", save, "--go"]);
      expect(fs.readFileSync(dir + "/mine", "utf8")).toBe("mine");
      expect([r.status, r.stderr]).toEqual([0, ""]);
      expect(there()).toEqual(["m2/today", "m2/unlisted", "m3/used", "m3/link"]);
      expect(fs.readFileSync(save + "/lg/m1/final/a.png", "utf8")).toBe("lg/m1/final");
      write("lg/../m2");
      expect(go(["--go"]).stderr).toContain("not <project>/<member>/<entry>");
      write("lg/m2/unlisted");
      fs.symlinkSync("/tmp", dir + "/also-tmp");
      for (const HEAVY_TMP of ["", "/tmp/", dir + "/also-tmp"]) expect(go([], { HEAVY_TMP }).stderr).toContain("a test without a temp folder of its own");
    } finally { c.kill(); }
  }, 60_000);

  it("the script reads the free space and takes the checkout's lock before the command", () => {
    const s = remoteScript({ cwdRel: "", cmd: ["x"], env: {}, out: null, slot: 1, r: "p" });
    const at = ["got a pc slot", PC_FREE_MARK, "git clone -q --shared ~/p.git ~/p-1", ".git/heavy-use; flock -n", "git fetch -q ~/p.git run-1", "refs/keep/p-1/HEAD", "starting the job"].map((x) => s.lastIndexOf(x));
    expect(at.every((x) => x > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(path.isAbsolute(bare)).toBe(true);
  });
});
