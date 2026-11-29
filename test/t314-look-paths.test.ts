import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lookAt, lookRow, tidyLooks } from "../core/paths.mjs";

// T314: a look's screenshot, target and recording never hold the home folder, so the push check (T306) passes a board
// with looks on it. `looks add` writes a path in the project relative to it and one under the home folder as `~/…`; every
// reader resolves those and an older look's full path; every queue write rewrites an older look's full path.
const CORE = path.resolve(__dirname, "..", "core");

describe("lookAt / lookRow / tidyLooks (T314)", () => {
  const root = "/h/me/proj", home = "/h/me";
  it("writes a path in the project relative to it, one under the home folder as ~/…, anything else as given", () => {
    expect(lookRow("/h/me/proj/shots/a.png", root, home)).toBe("shots/a.png");
    expect(lookRow("file:///h/me/proj/shots/a.png", root, home)).toBe("shots/a.png");
    expect(lookRow("/h/me/.cache/pm-out/t100-cap/calc-today.png", root, home)).toBe("~/.cache/pm-out/t100-cap/calc-today.png");
    expect(lookRow("/h/me/proj-team/eng1/x.png", root, home)).toBe("~/proj-team/eng1/x.png"); // a sibling isn't the project
    expect(lookRow("/tmp/x.png", root, home)).toBe("/tmp/x.png");
    for (const kept of ["shots/a.png", "~/a.png", "https://example.com/a.png", "", undefined]) expect(lookRow(kept as string, root, home)).toBe(kept);
  });
  it("reads all three forms, and a file:// URL, as a full path; a web address as it is", () => {
    expect(lookAt("shots/a.png", root, home)).toBe("/h/me/proj/shots/a.png");
    expect(lookAt("~/.cache/a.png", root, home)).toBe("/h/me/.cache/a.png");
    expect(lookAt("/h/me/proj/shots/a.png", root, home)).toBe("/h/me/proj/shots/a.png");
    expect(lookAt("file:///tmp/a.png", root, home)).toBe("/tmp/a.png");
    expect(lookAt("https://example.com/a.png", root, home)).toBe("https://example.com/a.png");
    expect(lookAt("shots/a.png", "", home)).toBe("shots/a.png");
  });
  it("lookAt undoes lookRow", () => {
    for (const p of ["/h/me/proj/a/b.png", "/h/me/x/y.webm", "/tmp/z.png"]) expect(lookAt(lookRow(p, root, home), root, home)).toBe(p);
  });
  it("tidyLooks rewrites every look's screenshot, target and recording, and nothing else", () => {
    const q = {
      decide: [{ id: "D1", link: "/h/me/proj/x.html" }],
      look: [{ id: "L1", screenshot: "/h/me/proj/s.png", target: "/h/me/b.png", recording: "file:///h/me/proj/r.webm", link: "/h/me/proj/x.html" }, { id: "L2", link: "https://x.test" }],
    };
    expect(tidyLooks(q, root, home)).toEqual({
      decide: [{ id: "D1", link: "/h/me/proj/x.html" }],
      look: [{ id: "L1", screenshot: "s.png", target: "~/b.png", recording: "r.webm", link: "/h/me/proj/x.html" }, { id: "L2", link: "https://x.test" }],
    });
    expect(tidyLooks({}, root, home)).toEqual({});
  });
});

describe("looks add and the gate with the three forms (T314)", () => {
  let dir: string, repo: string, state: string, home: string;
  function env() {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
    return { ...e, HOME: home, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp" };
  }
  const queue = () => path.join(repo, ".ringmaster", "decisions.json");
  const looks = () => JSON.parse(fs.readFileSync(queue(), "utf8")).look;
  function write(file: string, value: string | Buffer | object) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2));
  }
  function run(...args: string[]) {
    const r = spawnSync("node", [`${CORE}/looks.mjs`, ...args], { env: env(), encoding: "utf8", cwd: repo });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  }
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
  /** A PNG's header of w×h, then `fill` so each file's bytes (and digest) differ. */
  const png = (fill: string) => { const b = Buffer.alloc(33); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4); b.writeUInt32BE(13, 8); b.write("IHDR", 12, "ascii"); b.writeUInt32BE(400, 16); b.writeUInt32BE(300, 20); return Buffer.concat([b, Buffer.from(fill)]); };

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t314-")));
    home = dir;
    repo = dir + "/proj";
    state = dir + "/state";
    fs.mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    write(path.join(repo, ".gitignore"), ".ringmaster/\nshots/\n");
    write(path.join(repo, "app.txt"), "one\n");
    git("add", "-A");
    git("commit", "-qm", "start");
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "T1: a"], { stdio: "pipe", env: { ...process.env, GIT_COMMITTER_DATE: new Date(Date.now() - 30000).toISOString() } });
    write(path.join(repo, ".ringmaster", "config.json"), { name: "proj", dataDir: ".ringmaster" });
    write(queue(), { decide: [], look: [], run: [] });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const head = () => git("rev-parse", "HEAD").slice(0, 10);
  const look = (extra: object) => JSON.stringify({ id: "L1", what: "the row", branch: "main", kind: "feature", ...extra });

  it("--capture: a capture and before in the project go in relative; under the home folder as ~/…", () => {
    write(repo + "/shots/row-after.png", png("a1"));
    write(repo + "/shots/row-before.png", png("b1"));
    const a = run("add", look({}), "--capture", repo + "/shots/row-after.png");
    expect(a.code, a.err).toBe(0);
    write(home + "/.cache/pm-out/cap/calc-after.png", png("a2"));
    write(home + "/.cache/pm-out/cap/calc-before.png", png("b2"));
    const b = run("add", look({ id: "L2" }), "--capture", home + "/.cache/pm-out/cap/calc-after.png");
    expect(b.code, b.err).toBe(0);
    expect(looks().map((l: any) => [l.screenshot, l.target])).toEqual([
      ["shots/row-after.png", "shots/row-before.png"],
      ["~/.cache/pm-out/cap/calc-after.png", "~/.cache/pm-out/cap/calc-before.png"],
    ]);
    expect(fs.readFileSync(queue(), "utf8")).not.toContain(home);
  });

  it("without --capture: the same, and an older look's full path is rewritten on the save", () => {
    write(repo + "/shots/old.png", png("o"));
    write(repo + "/shots/old-before.png", png("ob"));
    write(queue(), { decide: [], look: [{ id: "L0", what: "old", branch: "main", verifiedAt: head(), screenshot: repo + "/shots/old.png", target: "file://" + repo + "/shots/old-before.png" }], run: [] });
    write(home + "/caps/s.png", png("s"));
    write(repo + "/shots/t.png", png("t"));
    const r = run("add", look({ verifiedAt: head(), screenshot: home + "/caps/s.png", target: repo + "/shots/t.png" }));
    expect(r.code, r.err).toBe(0);
    expect(looks().map((l: any) => [l.id, l.screenshot, l.target])).toEqual([
      ["L0", "shots/old.png", "shots/old-before.png"],
      ["L1", "~/caps/s.png", "shots/t.png"],
    ]);
  });

  it("the gate passes looks in all three forms", () => {
    write(repo + "/shots/rel.png", png("r"));
    write(home + "/caps/tilde.png", png("h"));
    write(dir + "/abs/full.png", png("f"));
    write(repo + "/shots/before.png", png("b"));
    const at = { branch: "main", verifiedAt: head(), target: "shots/before.png" };
    write(queue(), { decide: [], run: [], look: [
      { id: "L1", what: "rel", ...at, screenshot: "shots/rel.png" },
      { id: "L2", what: "tilde", ...at, screenshot: "~/caps/tilde.png", target: "~/caps/tilde.png" },
      { id: "L3", what: "abs", ...at, screenshot: dir + "/abs/full.png" },
    ] });
    const r = run("check");
    expect(r.code, r.err).toBe(0);
    expect(JSON.parse(r.out)).toEqual({ ok: ["L1", "L2", "L3"], bad: {} });
  });
});
