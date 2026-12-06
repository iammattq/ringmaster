// T509 step 3: `looks add` stamps a look with its card's concepts (core/concepts.mjs lookConcepts).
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

const CONCEPT = "---\ntype: mechanic\n---\n\n# Light\n\n## What it is\n\nLight pushes the dark back.\n\n## Changes\n\n- 2026-12-01 · Q9 · created\n";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t509-looks-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\nshots/\n");
  write(path.join(repo, "knowledge/light.md"), CONCEPT);
  git("add", "-A");
  git("commit", "-qm", "start", "--date", new Date(Date.now() - 60000).toISOString());
  git("checkout", "-qb", "t9-lamp");
  write(path.join(repo, "knowledge/light.md"), CONCEPT.replace("back.", "back, as far as the lamp reaches."));
  git("add", "-A");
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "T9: the lamp"], { stdio: "pipe", env: { ...process.env, GIT_COMMITTER_DATE: new Date(Date.now() - 30000).toISOString() } });
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("tasks/T9-lamp.md"), "# T9: the lamp\n\nTarget: x\n\nConcepts: knowledge/light.md\n\nSettled: none\n");
  write(data("tasks/reports/T9.md"), "## Concepts\n\n- knowledge/light.md: updated (design intent): the lamp sets how far light reaches\n");
  write(path.join(repo, "shots/lamp-before.png"), png(48, 32));
  write(path.join(repo, "shots/lamp-after.png"), png(48, 32));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("looks add on a card that names concepts (T509 step 3)", () => {
  it("stamps the look with each concept's diff and the report's words, design intent marked", () => {
    const r = run("add", JSON.stringify({ id: "L-T9", what: "the lamp", branch: "t9-lamp", kind: "feature" }), "--capture", "shots/lamp-after.png");
    expect(r.err).toBe("");
    expect(r.out).toContain("concepts: knowledge/light.md updated (design intent)");
    const [l] = looks();
    expect(l.concepts).toHaveLength(1);
    expect(l.concepts[0]).toMatchObject({ file: "knowledge/light.md", card: "T9", status: "updated", intent: true, words: "the lamp sets how far light reaches" });
    expect(l.concepts[0].diff).toContain("+Light pushes the dark back, as far as the lamp reaches.");
  });

  it("a given concepts field is replaced; a card naming none gets none", () => {
    write(data("tasks/T9-lamp.md"), "# T9: the lamp\n\nTarget: x\n\nSettled: none\n");
    const r = run("add", JSON.stringify({ id: "L-T9", what: "the lamp", branch: "t9-lamp", kind: "feature", concepts: [{ file: "x" }] }), "--capture", "shots/lamp-after.png");
    expect(r.code, r.err).toBe(0);
    expect(looks()[0].concepts).toBeUndefined();
  });
});
