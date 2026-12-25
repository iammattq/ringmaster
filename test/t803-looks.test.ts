// T803: a look's Good is taken at a later commit only when the designer signed it: the gate that excuses a stale look
// while its branch waits for a fix, and `looks add … --retake`. After the cut-over an unsigned one needs a new look.
import { spawnSync, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { beforeEach, expect, it } from "vitest";
import { CORE, PM, ROOT, config, data, dir, env, git, read, repo, state, write } from "./helpers/harness";
import { keyFile, passkey } from "./helpers/passkey";
import { touchLines } from "../core/board/press-touch.mjs";
import { pressPayload } from "../core/press-sign.mjs";

const key = passkey(), BRANCH = "feature/t50-dock";
const run = (script: string, args: string[]) => {
  const r = spawnSync("node", [path.resolve(CORE, script), ...args], { cwd: repo, encoding: "utf8", env: env({ ...PM, NODE_OPTIONS: `--import ${ROOT}/test/helpers/press-keys-hook.mjs`, TEST_PRESS_KEYS: `${dir}/etc-ringmaster/press-keys.json` }) });
  return { code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
};
const keys = (cutover: Record<string, string> = {}) => keyFile(dir, { keys: [key.entry], cutover });
const cut = () => keys({ [repo]: "2026-01-01T00:00:00Z" });
const looks = () => read(data("decisions.json")).look;
const misses = () => { try { return fs.readFileSync(`${state}/press-misses.jsonl`, "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
/** The designer's Good on the look, held while its branch waits for a fix; `signed` as the page signs it. */
function good(signed = true) {
  write(data("decisions-answers.json"), { L1: "Good" });
  write(`${state}/parked-answers.json`, { L1: { text: "Good", why: "conflict" } });
  const items = touchLines(repo, read(data("decisions.json")), [{ id: "L1", words: "Good" }], () => null);
  fs.appendFileSync(data("answer-presses.jsonl"), JSON.stringify({ at: new Date().toISOString(), press: randomUUID(), kind: "answers", ids: ["L1"], status: "received", ...(signed ? { signed: key.sign(pressPayload({ project: repo, items })) } : {}) }) + "\n");
}
const gate = () => {
  const r = run("../test/helpers/call.mjs", [`${CORE}/looks.mjs`, "gateFailures", JSON.stringify([{ look: looks() }, { root: repo, state, seen: `${state}/look-screenshots.json` }])]);
  expect(r.code, r.err).toBe(0);
  return JSON.parse(r.out);
};
const retake = () => run("looks.mjs", ["add", "{}", "--capture", "shots/new.png", "--retake", "L1"]);

/** A PNG of stripes, not one colour, in the size every shot here has. */
function picture(name: string) {
  const W = 40, H = 40, table = (b: Buffer) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (kind: string, body: Buffer) => { const at = Buffer.concat([Buffer.from(kind, "ascii"), body]), n = Buffer.alloc(8); n.writeUInt32BE(body.length); n.writeUInt32BE(table(at), 4); return Buffer.concat([n.subarray(0, 4), at, n.subarray(4)]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 6;
  const rows = Buffer.concat(Array.from({ length: H }, (_, y) => Buffer.concat([Buffer.from([0]), ...Array.from({ length: W }, (_, x) => Buffer.from([x * 6, y * 6, (x % 4) * 60, 255]))])));
  fs.mkdirSync(`${repo}/shots`, { recursive: true });
  fs.writeFileSync(`${repo}/shots/${name}`, Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]));
}
const commit = (msg: string, secondsAgo: number) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-qm", msg], { stdio: "pipe", env: { ...process.env, GIT_COMMITTER_DATE: new Date(Date.now() - secondsAgo * 1000).toISOString() } });

beforeEach(() => {
  config({ suite: "true" });
  write(`${dir}/machine.json`, {});
  git("init", "-q", "-b", "main");
  write(path.join(repo, ".gitignore"), ".ringmaster/\nshots/\n");
  git("add", ".gitignore"); commit("start", 60);
  git("checkout", "-qb", BRANCH);
  write(path.join(repo, "dock.txt"), "dock\n"); git("add", "dock.txt"); commit("T50: the dock", 30);
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  picture("row-before.png"); picture("row-after.png");
  const r = run("looks.mjs", ["add", JSON.stringify({ id: "L1", what: "the row", branch: BRANCH, kind: "feature" }), "--capture", "shots/row-after.png"]);
  expect(r.code, r.err).toBe(0);
});

it("a stale look is excused by its waiting Good only when that Good is signed, once cut over", () => {
  keys(); good(false); commit("T50: the fix", 0);
  expect(gate()).toEqual({});
  expect(misses()).toMatchObject([{ reader: "looks", id: "L1", refused: false }]);
  cut();
  expect(gate().L1).toMatch(/^stale:/);
  good();
  expect(gate()).toEqual({});
});

it("a retake keeps the Good over a merge of main, and over nothing else", () => {
  cut(); good(false);
  const fix = () => write(`${state}/reviewed.json`, { [BRANCH]: { head: git("rev-parse", "HEAD").trim() } });
  commit("T50: the fix", 0); fix(); picture("new.png");
  expect(retake().err).toMatch(/isn't signed.*post a new look/s);
  good();
  expect(retake().err).toMatch(/work on it that wasn't there when it was signed.*post a new look/s);
  keys();
  expect(retake().code).toBe(0);
  expect(looks()[0].screenshot).toBe("shots/new.png");
});
