// T245 (PM review v0.17.0, finding 5): `looks add` refuses a PNG screenshot that is mostly one colour (L-T241's black
// thumbnail; BLANK_SHARE, 99%), and a before/after pair of different pixel sizes unless `--sizes-differ "<why>"` is
// given, which goes on the end of the look's what.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BLANK_SHARE, gateFailures, oneColourShare } from "../core/looks.mjs";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string;
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp" };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: string | Buffer | object) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2));
}
const looks = () => JSON.parse(fs.readFileSync(data("decisions.json"), "utf8")).look;
function run(...args: string[]) {
  const r = spawnSync("node", [`${CORE}/looks.mjs`, ...args], { env: env(), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();

function crc32(b: Buffer) {
  let c = ~0;
  for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
function chunk(kind: string, body: Buffer) {
  const len = Buffer.alloc(4), crc = Buffer.alloc(4), kb = Buffer.from(kind, "ascii");
  len.writeUInt32BE(body.length); crc.writeUInt32BE(crc32(Buffer.concat([kb, body])));
  return Buffer.concat([len, kb, body, crc]);
}
/** A real RGBA PNG of w×h, each pixel from `at(x, y)`, rows filtered by turns (none, sub, up, average, Paeth: decoded the same). */
function png(w: number, h: number, at: (x: number, y: number) => [number, number, number, number?]) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const rows: Buffer[] = [];
  let prev = Buffer.alloc(w * 4);
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(w * 4);
    for (let x = 0; x < w; x++) { const [r, g, b, a = 255] = at(x, y); row.set([r, g, b, a], x * 4); }
    const f = y % 5, out = Buffer.alloc(w * 4);
    for (let i = 0; i < row.length; i++) {
      const a = i >= 4 ? row[i - 4] : 0, up = prev[i], c = i >= 4 ? prev[i - 4] : 0;
      const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
      const pred = [0, a, up, (a + up) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? up : c][f];
      out[i] = (row[i] - pred) & 0xff;
    }
    rows.push(Buffer.from([f]), out);
    prev = row;
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}
const black = (w = 40, h = 30) => png(w, h, () => [0, 0, 0]);
/** A page: white, with a grey bar and some text-like marks (about 10% not white). */
const page = (w = 40, h = 30) => png(w, h, (x, y) => (y < 3 ? [60, 60, 70] : (x * 7 + y * 3) % 23 === 0 ? [20, 20, 20] : [255, 255, 255]));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t245-looks-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\nshots/\n");
  write(path.join(repo, "app.txt"), "one\n");
  git("add", "-A");
  git("commit", "-qm", "start", "--date", new Date(Date.now() - 60000).toISOString());
  git("checkout", "-qb", "feature/a");
  write(path.join(repo, "a.txt"), "a");
  git("add", "-A");
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "T1: a"], { stdio: "pipe", env: { ...process.env, GIT_COMMITTER_DATE: new Date(Date.now() - 30000).toISOString() } });
  git("checkout", "-q", "main");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const look = (extra: object = {}) => JSON.stringify({ id: "L1", what: "the row", branch: "feature/a", kind: "feature", ...extra });

describe("oneColourShare", () => {
  const at = (name: string, b: Buffer) => { const f = path.join(dir, name); write(f, b); return oneColourShare(f); };
  it("is 1 for a black or a white frame, under the limit for a page", () => {
    expect(at("b.png", black())).toBe(1);
    expect(at("w.png", png(20, 20, () => [255, 255, 255]))).toBe(1);
    expect(at("t.png", png(20, 20, () => [9, 9, 9, 0]))).toBe(1);
    expect(at("p.png", page())).toBeLessThan(BLANK_SHARE);
    expect(at("p.png", page())).toBeGreaterThan(0.5);
  });
  it("counts near shades as one colour (8 levels)", () => {
    expect(at("n.png", png(10, 10, (x) => [x % 2 ? 0 : 5, 0, 0]))).toBe(1);
  });
  it("is null for a header-only PNG, another format, or no file", () => {
    expect(at("h.png", black().subarray(0, 40))).toBeNull();
    expect(at("x.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
    expect(oneColourShare(path.join(dir, "none.png"))).toBeNull();
  });
});

describe("looks add: a blank screenshot", () => {
  it("is refused, naming its share and the limit; nothing is queued", () => {
    write(path.join(repo, "shots/row-before.png"), page());
    write(path.join(repo, "shots/row-after.png"), black());
    const r = run("add", look(), "--capture", "shots/row-after.png");
    expect(r.code).toBe(1);
    expect(r.err).toContain("L1 not added: its screenshot shots/row-after.png is 100% one colour, a blank or black frame (the limit is 99%)");
    expect(looks()).toEqual([]);
  });
  it("a page passes", () => {
    write(path.join(repo, "shots/row-before.png"), page());
    write(path.join(repo, "shots/row-after.png"), page());
    expect(run("add", look(), "--capture", "shots/row-after.png").code).toBe(0);
    expect(looks().map((l: { id: string }) => l.id)).toEqual(["L1"]);
  });
});

describe("looks add: before and after of different sizes", () => {
  it("is refused without --sizes-differ", () => {
    write(path.join(repo, "shots/row-before.png"), page(40, 30));
    write(path.join(repo, "shots/row-after.png"), page(30, 40));
    const r = run("add", look(), "--capture", "shots/row-after.png");
    expect(r.code).toBe(1);
    expect(r.err).toContain("its before and after differ in size (the target shots/row-before.png is 40×30, the screenshot shots/row-after.png 30×40)");
    expect(r.err).toContain('--sizes-differ "<why>"');
    expect(looks()).toEqual([]);
  });
  it("is added with --sizes-differ, the why on its what", () => {
    write(path.join(repo, "shots/row-before.png"), page(40, 30));
    write(path.join(repo, "shots/row-after.png"), page(30, 40));
    const r = run("add", look(), "--capture", "shots/row-after.png", "--sizes-differ", "the new row is taller");
    expect(r.code, r.err).toBe(0);
    expect(looks()[0].what).toBe("the row (Sizes differ: the new row is taller)");
  });
  it("--sizes-differ needs words", () => {
    write(path.join(repo, "shots/row-after.png"), page());
    expect(run("add", look(), "--capture", "shots/row-after.png", "--sizes-differ", " ").code).toBe(2);
  });
});

// T245 (item 9): a commit after the screenshot that touches only the capture script (board/e2e/) doesn't make it stale
describe("looks add: a capture-script commit after the screenshot", () => {
  function later(file: string) {
    git("checkout", "-q", "feature/a");
    write(path.join(repo, file), "x\n");
    git("add", "-A");
    git("commit", "-qm", `T1: ${file}`);
    git("checkout", "-q", "main");
  }
  function shots() {
    write(path.join(repo, "shots/row-before.png"), page());
    write(path.join(repo, "shots/row-after.png"), page());
    const old = new Date(Date.now() - 20000);
    fs.utimesSync(path.join(repo, "shots/row-after.png"), old, old);
  }
  it("passes when every later commit touches only board/e2e/", () => {
    shots();
    later("board/e2e/capture-row.mjs");
    const r = run("add", look(), "--capture", "shots/row-after.png");
    expect(r.code, r.err).toBe(0);
  });
  it("is still stale when a later commit touches anything else", () => {
    shots();
    later("board/e2e/capture-row.mjs");
    later("board/src/Row.tsx");
    const r = run("add", look(), "--capture", "shots/row-after.png");
    expect(r.code).toBe(1);
    expect(r.err).toContain("screenshot is older than feature/a's head commit");
  });
});

describe("approved looks waiting for a fix (T704)", () => {
  const answers = () => data("decisions-answers.json");
  const parked = () => dir + "/state/parked-answers.json";
  beforeEach(() => {
    write(repo + "/shots/row-before.png", page());
    write(repo + "/shots/row-after.png", page());
    expect(run("add", look(), "--capture", "shots/row-after.png").code).toBe(0);
    write(answers(), { L1: "Good" });
    write(parked(), { L1: { text: "Good", why: "conflict" } });
    git("checkout", "-q", "feature/a");
  });

  it("excuses only stale looks while the current bare Good matches the park", () => {
    git("commit", "--allow-empty", "-qm", "fix");
    write(repo + "/shots/row-after.png", page());
    const bad = (row = looks()[0]) => gateFailures({ look: [row] }, { root: repo, state: dir + "/state", seen: dir + "/state/look-screenshots.json" });
    expect(bad()).toEqual({});
    expect(bad({ ...looks()[0], target: "" })).toEqual({ L1: expect.stringMatching(/^no target; stale: /) });
    write(answers(), { L1: "GOOD" });
    expect(bad().L1).toMatch(/^stale:/);
    write(answers(), { L1: "Good with notes" });
    write(parked(), { L1: { text: "Good with notes" } });
    expect(bad().L1).toMatch(/^stale:/);
    write(answers(), { L1: "Good" });
    write(parked(), {});
    expect(bad().L1).toMatch(/^stale:/);
  });

  it.each(["parked", "held"])("checks a %s Good against the approved commit and still requires both pictures", source => {
    if (source === "held") {
      write(parked(), {});
      write(dir + "/state/held-merges.json", [{ answers: { L1: "Good" } }]);
    }
    const approved = Number(git("log", "-1", "--format=%ct"));
    const shot = repo + "/shots/row-after.png";
    fs.utimesSync(shot, approved + 1, approved + 1);
    write(repo + "/app.txt", "changed after approval");
    git("commit", "-qam", "fix");
    expect(Number(git("log", "-1", "--format=%ct"))).toBeGreaterThan(approved + 1);
    const bad = () => gateFailures({ look: looks() }, { root: repo, state: dir + "/state", seen: dir + "/state/look-screenshots.json" });
    expect(bad()).toEqual({});
    fs.unlinkSync(shot);
    expect(bad().L1).toBe("screenshot shots/row-after.png not found");
    write(shot, page());
    fs.unlinkSync(repo + "/shots/row-before.png");
    expect(bad().L1).toBe("target shots/row-before.png not found");
  });

  const retake = (json = "{}") => run("add", json, "--capture", "shots/new.png", "--retake", "L1");
  const review = () => write(dir + "/state/reviewed.json", { "feature/a": { head: git("rev-parse", "HEAD") } });
  const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));

  it("retakes a visible conflict resolution in place, keeping the answer, park and question", () => {
    const old = looks()[0], park = read(parked());
    git("checkout", "-q", "main");
    write(repo + "/a.txt", "main");
    git("add", "a.txt");
    git("commit", "-qm", "main adds a too");
    git("checkout", "-q", "feature/a");
    expect(() => git("merge", "main")).toThrow();
    write(repo + "/a.txt", "resolved");
    git("add", "a.txt");
    git("commit", "-qm", "Merge main");
    expect(JSON.parse(run("check").out).bad.L1).toContain("conflict fix touches a.txt");
    write(repo + "/shots/new.png", page(50));
    write(repo + "/shots/base.png", page(50));
    const result = retake(look({ target: "shots/base.png", what: "changed", verifiedAt: "fake" }));
    expect(result.code, result.err).toBe(0);
    const verifiedAt = git("rev-parse", "--short=10", "HEAD");
    expect(looks()).toEqual([{ ...old, screenshot: "shots/new.png", target: "shots/base.png", verifiedAt }]);
    expect(read(dir + "/state/look-heads.json").L1.verifiedAt).toBe(verifiedAt);
    expect(read(answers())).toEqual({ L1: "Good" });
    expect(read(parked())).toEqual(park);
    expect(JSON.parse(run("check").out).bad).toEqual({});
  });

  it("requires a review for a fix and keeps the old target when omitted", () => {
    git("commit", "--allow-empty", "-qm", "fix");
    write(repo + "/shots/new.png", page());
    expect(retake().err).toContain("ringmaster reviewed");
    review();
    write(repo + "/shots/new.png", black());
    expect(retake().err).toContain("blank or black frame");
    write(repo + "/shots/new.png", page(50));
    expect(retake().err).toContain("differ in size");
    expect(looks()[0].screenshot).toBe("shots/row-after.png");
    write(repo + "/shots/new.png", page());
    expect(retake().code).toBe(0);
    expect(looks()[0].target).toBe("shots/row-before.png");
  });

  it("refuses a changed branch, a non-approval and even a reviewed rewrite", () => {
    const old = looks();
    write(repo + "/shots/new.png", page());
    expect(retake(look({ branch: "main" })).err).toContain("cannot change");
    write(answers(), { L1: "Good with notes" });
    expect(retake().err).toContain("bare Good");
    write(answers(), { L1: "Good" });
    git("commit", "--amend", "-qm", "rewrite");
    review();
    expect(retake().err).toContain("rewrite needs a new look");
    expect(looks()).toEqual(old);
  });
});
