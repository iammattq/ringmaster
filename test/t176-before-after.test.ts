import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { editLook, imageSize } from "../core/looks.mjs";

// T176 (D-beforeAfter): a look's target is the before image of the same frame, so the board's slider can line the pair
// up. `looks add` refuses a target that isn't a png/jpg/webp file (saying how to take the before), takes a look with
// "noBefore": "<why>" instead and shows the why on it, and warns when before and after differ in pixel size.
// Run as the CLI runs it, against a scratch project and its git repo.
const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string, state: string;

function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp" };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: string | Buffer | object) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const looks = () => read(data("decisions.json")).look;
function run(...args: string[]) {
  const r = spawnSync("node", [`${CORE}/looks.mjs`, ...args], { env: env(), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();

/** The first bytes of a PNG of w×h: enough for its header. */
function png(w: number, h: number) {
  const b = Buffer.alloc(33);
  b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4); b.writeUInt32BE(13, 8); b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}
/** A JPEG's start: SOI, an APP0 segment to skip, then a baseline frame of w×h. */
function jpeg(w: number, h: number) {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, ...Buffer.from("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const sof = Buffer.alloc(19);
  sof.writeUInt16BE(0xffc0, 0); sof.writeUInt16BE(17, 2); sof[4] = 8; sof.writeUInt16BE(h, 5); sof.writeUInt16BE(w, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof]);
}
/** A WebP's start, in each of its three forms. */
function webp(kind: "VP8 " | "VP8L" | "VP8X", w: number, h: number) {
  const b = Buffer.alloc(32);
  b.write("RIFF", 0, "ascii"); b.writeUInt32LE(24, 4); b.write("WEBP", 8, "ascii"); b.write(kind, 12, "ascii");
  if (kind === "VP8 ") { b[23] = 0x9d; b[24] = 0x01; b[25] = 0x2a; b.writeUInt16LE(w, 26); b.writeUInt16LE(h, 28); }
  if (kind === "VP8L") {
    b[20] = 0x2f;
    const bits = (w - 1) | ((h - 1) << 14);
    b.writeUInt32LE(bits >>> 0, 21);
  }
  if (kind === "VP8X") { b.writeUIntLE(w - 1, 24, 3); b.writeUIntLE(h - 1, 27, 3); }
  return b;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t176-"));
  repo = dir + "/proj";
  state = dir + "/state";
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

describe("looks add: the target is the before image (T176)", () => {
  it("refuses a target that isn't an image file, saying how to take the before and naming noBefore", () => {
    write(path.join(repo, "shots/row-after.png"), png(402, 800));
    write(path.join(repo, "ref/brief.md"), "the brief");
    const r = run("add", look({ target: "ref/brief.md" }), "--capture", "shots/row-after.png");
    expect(r.code).toBe(1);
    expect(r.err).toContain(`L1 not added: its target "ref/brief.md" isn't an image file (png, jpg or webp)`);
    expect(r.err).toContain("on main's commit");
    expect(r.err).toContain("<frame>-before.png beside <frame>-after.png");
    expect(r.err).toContain(`"noBefore": "<why>"`);
    expect(looks()).toEqual([]);
  });
  it("refuses a URL target, and no target at all, the same way", () => {
    write(path.join(repo, "shots/row-after.png"), png(402, 800));
    expect(run("add", look({ target: "https://example.com/row.png" }), "--capture", "shots/row-after.png").err).toContain(`isn't an image file`);
    const none = run("add", look(), "--capture", "shots/row-after.png");
    expect(none.err).toContain("L1 not added: no target.");
    expect(none.err).toContain(`"noBefore"`);
    expect(looks()).toEqual([]);
  });
  it("takes a png, jpg or webp target (a file:// one too)", () => {
    for (const [i, t] of ["ref/b.png", "ref/b.jpg", "ref/b.JPEG", "ref/b.webp"].entries()) {
      write(path.join(repo, t), "before");
      write(path.join(repo, `shots/s${i}.png`), `after ${i}`);
      const r = run("add", look({ id: `L${i}`, target: i === 3 ? "file://" + path.join(repo, t) : t }), "--capture", `shots/s${i}.png`);
      expect(r.code, r.err).toBe(0);
    }
    expect(looks().map((l: { id: string }) => l.id)).toEqual(["L0", "L1", "L2", "L3"]);
  });
  it("noBefore lets a look with no before through, any file or URL as its target, and shows the why on it", () => {
    write(path.join(repo, "shots/new.png"), png(402, 800));
    const r = run("add", look({ target: "https://example.com/brief", noBefore: "a brand-new screen" }), "--capture", "shots/new.png");
    expect(r.code, r.err).toBe(0);
    expect(looks()[0]).toMatchObject({ noBefore: "a brand-new screen", what: "the row (No before: a brand-new screen)", target: "https://example.com/brief" });
  });
  it("noBefore needs words; it doesn't stand in for the target the gate still asks for", () => {
    write(path.join(repo, "shots/new.png"), png(402, 800));
    expect(run("add", look({ target: "https://x.test/", noBefore: " " }), "--capture", "shots/new.png").err).toBe(`L1 not added: "noBefore" says why the look has no before, in words`);
    expect(run("add", look({ target: "https://x.test/", noBefore: true }), "--capture", "shots/new.png").code).toBe(1);
    expect(run("add", look({ noBefore: "new" }), "--capture", "shots/new.png").err).toContain("no target");
    expect(looks()).toEqual([]);
  });
});

describe("looks edit keeps a look's noBefore why (T176)", () => {
  const q = { decide: [], run: [], look: [{ id: "L1", what: "the row (No before: a brand-new screen)", noBefore: "a brand-new screen", branch: "feature/a" }, { id: "L2", what: "x" }] };
  it("a new what gets the why back on its end; one that already says it, or a look without noBefore, is left as written", () => {
    expect(editLook(q, "L1", { what: "the new row" }).look[0]).toMatchObject({ what: "the new row (No before: a brand-new screen)", noBefore: "a brand-new screen" });
    expect(editLook(q, "L1", { what: "row (No before: a brand-new screen) again" }).look[0].what).toBe("row (No before: a brand-new screen) again");
    expect(editLook(q, "L1", { title: "T" }).look[0].what).toBe("the row (No before: a brand-new screen)");
    expect(editLook(q, "L2", { what: "y" }).look[1].what).toBe("y");
  });
  it("through the CLI, on a look noBefore added", () => {
    write(path.join(repo, "shots/new.png"), png(402, 800));
    expect(run("add", look({ target: "https://example.com/brief", noBefore: " a brand-new screen " }), "--capture", "shots/new.png").code).toBe(0);
    expect(run("edit", "L1", "--what", "the new row").code).toBe(0);
    expect(looks()[0]).toMatchObject({ what: "the new row (No before: a brand-new screen)", noBefore: "a brand-new screen" });
  });
});

describe("looks add: before and after of different sizes (T176)", () => {
  // T245 (PM review v0.17.0, finding 5): refused now, unless --sizes-differ says why (test/looks-blank-sizes.test.ts)
  it("refuses, naming both sizes", () => {
    write(path.join(repo, "shots/row-before.png"), png(1440, 900));
    write(path.join(repo, "shots/row-after.png"), png(402, 874));
    const r = run("add", look(), "--capture", "shots/row-after.png");
    expect(r.code).toBe(1);
    expect(r.err).toContain("L1 not added: its before and after differ in size (the target shots/row-before.png is 1440×900, the screenshot shots/row-after.png 402×874)");
    expect(looks()).toEqual([]);
  });
  it("says nothing when they match, across file types, or when a size can't be read", () => {
    write(path.join(repo, "shots/row-before.jpg"), jpeg(402, 874));
    write(path.join(repo, "shots/row-after.png"), png(402, 874));
    expect(run("add", look({ target: "shots/row-before.jpg" }), "--capture", "shots/row-after.png")).toMatchObject({ code: 0, err: "" });
    write(path.join(repo, "shots/b-before.png"), "not really a png");
    write(path.join(repo, "shots/b-after.png"), png(10, 10));
    expect(run("add", look({ id: "L2" }), "--capture", "shots/b-after.png")).toMatchObject({ code: 0, err: "" });
  });
});

describe("imageSize", () => {
  const at = (name: string, bytes: Buffer) => { const f = path.join(dir, name); write(f, bytes); return imageSize(f); };
  it("reads PNG, JPEG and the three WebP forms from their headers", () => {
    expect(at("a.png", png(1440, 900))).toEqual({ width: 1440, height: 900 });
    expect(at("a.jpg", jpeg(402, 874))).toEqual({ width: 402, height: 874 });
    expect(at("a.webp", webp("VP8 ", 640, 480))).toEqual({ width: 640, height: 480 });
    expect(at("b.webp", webp("VP8L", 1024, 3000))).toEqual({ width: 1024, height: 3000 });
    expect(at("c.webp", webp("VP8X", 2880, 1800))).toEqual({ width: 2880, height: 1800 });
  });
  it("is null for anything else, a cut-short header, or no file", () => {
    expect(at("x.png", Buffer.from("pixels"))).toBeNull();
    expect(at("y.png", png(10, 10).subarray(0, 20))).toBeNull();
    expect(at("z.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
    expect(imageSize(path.join(dir, "none.png"))).toBeNull();
  });
});
