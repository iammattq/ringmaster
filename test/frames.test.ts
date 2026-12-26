// T229: `ringmaster frames` cuts a to-do's screen recording into frames and contact sheets for the PM, with ffmpeg: a
// whole-clip overview at a few frames a second, or every frame of a range, each frame named and labelled with its time
// in ms; it prints the clip's length, frame rate and size. On the small fixture clips in test/fixtures/t229 (2 s at
// 10 fps, 160×120; an iPhone-style HEVC .mov, 1 s at 30 fps).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cut, outFor, parseArgs } from "../core/frames.mjs";

const ROOT = path.resolve(__dirname, "..");
// reads: test/fixtures/t229
const CLIP = path.join(__dirname, "fixtures", "t229", "clip.mp4"), HEVC = path.join(__dirname, "fixtures", "t229", "hevc.mov");
let tmp: string, proj: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "frames-test-"));
  proj = path.join(tmp, "proj");
  fs.mkdirSync(path.join(proj, ".ringmaster"), { recursive: true });
  fs.writeFileSync(path.join(proj, ".ringmaster", "config.json"), JSON.stringify({ name: "proj" }));
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

function frames(...args: string[]) {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
  return spawnSync("node", [ROOT + "/core/frames.mjs", ...args], { cwd: proj, encoding: "utf8", env: { ...env, RINGMASTER_TMP: tmp, RINGMASTER_PROJECT: proj } });
}
const out = (...p: string[]) => path.join(tmp, "ringmaster", "proj", "frames", ...p);
const pngs = (dir: string) => fs.readdirSync(dir).filter(f => f.endsWith(".png")).sort();
/** A PNG's width and height, from its IHDR. */
const size = (f: string) => { const b = fs.readFileSync(f); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

describe("ringmaster frames (T229)", () => {
  it("reads its arguments: a recording, --from/--to in seconds, --fps above 0", () => {
    expect(parseArgs(["a.mov"])).toEqual({ file: "a.mov", from: null, to: null, fps: null });
    expect(parseArgs(["a.mov", "--from", "1.5", "--to", "3", "--fps", "12"])).toEqual({ file: "a.mov", from: 1.5, to: 3, fps: 12 });
    expect(parseArgs([]).error).toMatch(/^usage/);
    expect(parseArgs(["a.mov", "--from", "x"]).error).toBe("--from needs a number of seconds");
    expect(parseArgs(["a.mov", "--fps", "0"]).error).toBe("--fps needs a number above 0");
    expect(parseArgs(["a.mov", "--from", "3", "--to", "2"]).error).toBe("--to must come after --from");
  });

  it("without a range: a whole-clip overview at 4 frames a second, each named by its time, one contact sheet; prints the length, rate and size", () => {
    const r = frames(CLIP);
    expect(r.status, r.stderr).toBe(0);
    const lines = r.stdout.trim().split("\n");
    expect(lines[0]).toBe("clip.mp4: 2.00 s, 10 fps, 160×120 (20 frames)");
    expect(lines[1]).toBe(`8 frames (overview, 4 a second), 0–1800 ms: ${out("clip", "overview")}/ (each named <n>-<ms>ms.png)`);
    expect(lines).toContain("  " + out("clip", "overview", "sheet-01.png"));
    // the first frame in each quarter second, at its own time (10 fps: 0, 300, 500, 800 … ms)
    expect(pngs(out("clip", "overview"))).toEqual(["0001-00000ms.png", "0002-00300ms.png", "0003-00500ms.png", "0004-00800ms.png", "0005-01000ms.png", "0006-01300ms.png", "0007-01500ms.png", "0008-01800ms.png", "sheet-01.png"]);
    expect(size(out("clip", "overview", "0001-00000ms.png"))).toEqual([160, 120]);
    // the sheet: 4 across at 360 px each, with a 6 px margin and padding
    expect(size(out("clip", "overview", "sheet-01.png"))[0]).toBe(6 + 4 * 360 + 3 * 6 + 6);
  });

  it("a range gives every frame in it, into its own folder; --fps thins it; a second run replaces the first", () => {
    const r = frames(CLIP, "--from", "0.5", "--to", "1");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("5 frames (every frame), 500–900 ms: " + out("clip", "0.5-1s") + "/");
    expect(pngs(out("clip", "0.5-1s"))).toEqual(["0001-00500ms.png", "0002-00600ms.png", "0003-00700ms.png", "0004-00800ms.png", "0005-00900ms.png", "sheet-01.png"]);
    // the overview, made earlier, is left alone; the range's folder is emptied before each run
    frames(CLIP);
    fs.writeFileSync(out("clip", "0.5-1s", "stale.png"), "");
    const thin = frames(CLIP, "--from", "0.5", "--to", "1", "--fps", "5");
    // the first frame in each fifth of a second: 0.5 s, 0.6 s (0.6–0.8), 0.8 s (0.8–1.0)
    expect(thin.stdout).toContain("3 frames (5 a second), 500–800 ms");
    expect(pngs(out("clip", "0.5-1s"))).toEqual(["0001-00500ms.png", "0002-00600ms.png", "0003-00800ms.png", "sheet-01.png"]);
    expect(pngs(out("clip", "overview"))).toHaveLength(9);
  });

  it("cuts an iPhone-style HEVC .mov too (the board can't play it everywhere, ffmpeg can); --from alone runs to the end", () => {
    const r = frames(HEVC, "--from", "0.8");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/^hevc\.mov: 1\.00 s, 30 fps, 160×120 \(30 frames\)\n6 frames \(every frame\), 800–967 ms: /);
    expect(pngs(out("hevc", "0.8-1s"))).toHaveLength(7);
  });

  it("refuses a missing file, a file with no video and a range past the end, saying why", () => {
    expect(frames(path.join(tmp, "nope.mov")).stderr).toBe(`ringmaster frames: no file ${path.join(tmp, "nope.mov")}\n`);
    const text = path.join(tmp, "notes.mov");
    fs.writeFileSync(text, "just text");
    const bad = frames(text);
    expect([bad.status, bad.stderr]).toEqual([1, expect.stringMatching(/^ringmaster frames: (can't read|.* has no video)/)]);
    expect(frames(CLIP, "--from", "5").stderr).toBe("ringmaster frames: --from 5 is past the clip's end (2.00 s)\n");
  });

  it("with an ffmpeg that has no drawtext (a static build without freetype), the frames go unlabelled, still named by time", () => {
    const o = path.join(tmp, "plain");
    const r = cut(CLIP, { from: 0, to: 0.3, fps: null }, o, false);
    expect(r.labelled).toBe(false);
    expect(pngs(o)).toEqual(["0001-00000ms.png", "0002-00100ms.png", "0003-00200ms.png", "sheet-01.png"]);
  });

  it("a name of dots alone stays inside frames/, as clip", () => {
    expect(outFor("/x/...mov", { from: null, to: null }, { duration: 1 }, "/s")).toBe("/s/frames/clip/overview");
    expect(outFor("/x/..mov", { from: 0, to: 1 }, { duration: 1 }, "/s")).toBe("/s/frames/clip/0-1s");
    expect(outFor("/x/a b.mov", { from: null, to: null }, { duration: 1 }, "/s")).toBe("/s/frames/a-b/overview");
  });

  it("runs as `ringmaster frames`", () => {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
    const said = execFileSync(ROOT + "/bin/ringmaster", ["frames", CLIP, "--to", "0.3"], { cwd: proj, encoding: "utf8", env: { ...env, RINGMASTER_TMP: tmp, RINGMASTER_PROJECT: proj } });
    expect(said).toContain("3 frames (every frame), 0–200 ms");
  });
});
