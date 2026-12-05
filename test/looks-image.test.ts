// T420 (D-imgproc rule 4): a look on an image card (a brief with `Image reference: <path> — controls <roles>`) puts the
// picture beside the designer's reference, carries a phone-size capture of it in the real card, and a still when its
// link is a page. `looks add` refuses it without them; a look on any other card is checked as before.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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

/** An RGB PNG of w×h: a gradient, or one colour (`flat`). */
function png(w: number, h: number, flat = false) {
  const crc = (b: Buffer) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (kind: string, body: Buffer) => { const l = Buffer.alloc(4), c = Buffer.alloc(4), k = Buffer.from(kind); l.writeUInt32BE(body.length); c.writeUInt32BE(crc(Buffer.concat([k, body]))); return Buffer.concat([l, k, body, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = [];
  for (let y = 0; y < h; y++) { rows.push(Buffer.from([0])); for (let x = 0; x < w; x++) rows.push(flat ? Buffer.from([0, 0, 0]) : Buffer.from([(x * 7) & 255, (y * 5) & 255, 90])); }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t420-looks-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\nshots/\n");
  write(path.join(repo, "app.txt"), "one\n");
  git("add", "-A");
  git("commit", "-qm", "start", "--date", new Date(Date.now() - 60000).toISOString());
  git("checkout", "-qb", "feature/t1-boombox");
  write(path.join(repo, "a.txt"), "a");
  git("add", "-A");
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "T1: a"], { stdio: "pipe", env: { ...process.env, GIT_COMMITTER_DATE: new Date(Date.now() - 30000).toISOString() } });
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("tasks/T1-boombox.md"), "# T1: Boombox\n\nImage reference: refs/phoenix.png — controls brushwork and how light follows form\n");
  write(data("tasks/T2-plain.md"), "# T2: Plain\n\nTarget: x.\n");
  write(path.join(repo, "refs/phoenix.png"), png(60, 40));
  write(path.join(repo, "refs/other.png"), png(60, 40));
  write(path.join(repo, "shots/boombox.png"), png(48, 32));
  write(path.join(repo, "shots/card-phone.png"), png(390, 844));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const look = (extra: object = {}) => JSON.stringify({ id: "L-T1-boombox", what: "the boombox", branch: "feature/t1-boombox", kind: "feature", ...extra });

describe("looks add on an image card", () => {
  it("fills the target with the reference, marks it a reference, keeps the phone capture, and lets the sizes differ", () => {
    const r = run("add", look({ phone: "shots/card-phone.png" }), "--capture", "shots/boombox.png");
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toContain("target: refs/phoenix.png (T1's reference)");
    expect(looks()[0]).toMatchObject({ target: "refs/phoenix.png", reference: true, phone: "shots/card-phone.png" });
  });

  it("refuses a target that isn't the reference, or reference false", () => {
    expect(run("add", look({ phone: "shots/card-phone.png", target: "refs/other.png" }), "--capture", "shots/boombox.png").err).toContain("Its target is the designer's reference, so the board shows it beside the result: refs/phoenix.png, not refs/other.png");
    expect(run("add", look({ phone: "shots/card-phone.png", reference: false }), "--capture", "shots/boombox.png").err).toContain('"reference" is true');
    expect(looks()).toEqual([]);
  });

  it("refuses a look without a phone capture, one too wide, or one blank", () => {
    expect(run("add", look(), "--capture", "shots/boombox.png").err).toContain('It needs "phone": a capture of the picture in the real card at phone size');
    write(path.join(repo, "shots/wide.png"), png(1400, 2000));
    expect(run("add", look({ phone: "shots/wide.png" }), "--capture", "shots/boombox.png").err).toContain("is 1400x2000px");
    // review 1: a desktop capture under the width (1280 x 720) isn't a phone's: a phone capture is portrait
    write(path.join(repo, "shots/desktop.png"), png(1280, 720));
    expect(run("add", look({ phone: "shots/desktop.png" }), "--capture", "shots/boombox.png").err).toContain("is 1280x720px: take it at phone size, portrait");
    write(path.join(repo, "shots/black.png"), png(390, 844, true));
    expect(run("add", look({ phone: "shots/black.png" }), "--capture", "shots/boombox.png").err).toContain("a blank or black frame");
    expect(looks()).toEqual([]);
  });

  it("a look whose link is a page needs a still of it", () => {
    write(path.join(repo, "demo/index.html"), "<canvas></canvas>");
    const page = { phone: "shots/card-phone.png", link: "demo/index.html" };
    expect(run("add", look(page), "--capture", "shots/boombox.png").err).toContain('it needs "still", a static image of it');
    write(path.join(repo, "shots/still.png"), png(390, 844));
    expect(run("add", look({ ...page, still: "shots/still.png" }), "--capture", "shots/boombox.png").code).toBe(0);
    expect(looks()[0].still).toBe("shots/still.png");
  });

  it("refuses a study look: the pair shows only on a capture look", () => {
    expect(run("add", JSON.stringify({ id: "L-T1-study", what: "x", study: true, link: "http://localhost:1/p/x/" })).err).toContain("a capture look");
  });

  it("finds the card from the look's branch when its id has no code", () => {
    expect(run("add", JSON.stringify({ id: "L77", what: "x", branch: "feature/t1-boombox", kind: "feature" }), "--capture", "shots/boombox.png").err).toContain("T1 is an image card");
  });
});

describe("looks add on any other card", () => {
  it("is as before: no phone needed, and the before/after rule applies", () => {
    write(path.join(repo, "shots/row-before.png"), png(48, 32));
    write(path.join(repo, "shots/row-after.png"), png(48, 32));
    const r = run("add", JSON.stringify({ id: "L-T2-row", what: "row", branch: "feature/t1-boombox", kind: "feature" }), "--capture", "shots/row-after.png");
    // its branch is T1's: an image card; the same look on a plain branch passes without a phone
    expect(r.err).toContain("T1 is an image card");
    git("checkout", "-qb", "feature/t2-plain");
    write(path.join(repo, "shots/row-after.png"), png(48, 32));
    const plain = run("add", JSON.stringify({ id: "L-T2-row", what: "row", branch: "feature/t2-plain", kind: "feature" }), "--capture", "shots/row-after.png");
    expect(plain.err).toBe("");
    expect(plain.code).toBe(0);
    expect(looks()[0].phone).toBeUndefined();
    expect(looks()[0].target).toBe("shots/row-before.png");
  });
});
