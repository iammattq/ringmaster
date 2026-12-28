// T1086: nothing that acts on the designer's answer looks for a signature. A key is saved here, in a file that still has
// this project's old cut-over in it, and every answer is one plain press: what was let through still is, and what was
// refused still is, by the check that was there beside the signature. The scripts are started as the CLI starts them.
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CORE, PM, ROOT, config, data, dir, env, git, read, repo, state, write } from "./helpers/harness";
import { keyFile, passkey } from "./helpers/passkey";

const BRANCH = "feature/t50-dock", TOP = "feature/t51-top";
const run = (script: string, args: string[]) => {
  const r = spawnSync("node", [path.resolve(CORE, script), ...args], { cwd: repo, encoding: "utf8", env: env({ RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", HEAVY_LOCK_DIR: dir + "/locks", ...PM, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", NODE_OPTIONS: `--import ${ROOT}/test/helpers/press-keys-hook.mjs`, TEST_PRESS_KEYS: `${dir}/etc-ringmaster/press-keys.json` }) });
  return { code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
};
const head = (ref: string) => git("rev-parse", "--short=10", ref).trim();
const inMain = (ref: string) => spawnSync("git", ["-C", repo, "merge-base", "--is-ancestor", ref, "main"]).status === 0;
const answers = (given: Record<string, string>) => write(data("decisions-answers.json"), given);
const onQueue = (q: Record<string, unknown>) => write(data("decisions.json"), { decide: [], look: [], run: [], ...q });
const decide = (id: string, branch: string, more = {}) => ({ id, title: `Merge ${id}?`, kind: "feature", branch, head: head(branch), options: ["Merge", "Hold"], ...more });
/** Commits `file` on the branch checked out, `secondsAgo` old. */
function commit(file: string, msg: string, secondsAgo = 0) {
  write(path.join(repo, file), msg + "\n"); git("add", file);
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", msg], { stdio: "pipe", env: { ...process.env, GIT_COMMITTER_DATE: new Date(Date.now() - secondsAgo * 1000).toISOString() } });
}
const on = (branch: string, work: () => void) => { git("checkout", "-q", branch); work(); git("checkout", "-q", "main"); };

beforeEach(() => {
  config({ suite: "true" });
  write(dir + "/machine.json", {});
  keyFile(dir, { keys: [passkey().entry], cutover: { [repo]: "2026-01-01T00:00:00Z" } });
  git("init", "-q", "-b", "main");
  write(path.join(repo, ".gitignore"), ".ringmaster/\nshots/\n");
  git("add", ".gitignore"); git("commit", "-qm", "start");
  git("branch", BRANCH);
  on(BRANCH, () => commit("dock.txt", "T50: the dock", 30));
});
afterEach(() => { expect(fs.existsSync(`${state}/press-misses.jsonl`)).toBe(false); });

describe("ringmaster merge", () => {
  const merge = () => run("merge.mjs", [BRANCH, "D-T50m"]);
  const refused = (why: string | RegExp) => {
    const r = merge();
    expect(r.code).toBe(1);
    expect(r.err).toMatch(why);
    expect(inMain(BRANCH)).toBe(false);
    expect(read(data("decisions.json")).decide).toHaveLength(1);
  };
  beforeEach(() => onQueue({ decide: [decide("D-T50m", BRANCH)] }));

  it("an unsigned Merge merges, at the head the question showed", () => {
    answers({ "D-T50m": "Merge" });
    const r = merge();
    expect(r.code, r.err).toBe(0);
    expect(inMain(BRANCH)).toBe(true);
  });

  it("with no answer, a no, or a newer answer that takes the Merge back, it is refused", () => {
    refused(/D-T50m/);
    answers({ "D-T50m": "Hold" }); refused(/Hold/);
    answers({ "D-T50m": "Merge" }); answers({ "D-T50m": "Hold: not yet" }); refused(/Hold: not yet/);
  });

  it("a head that moved since the question is refused until the reviewer passes it", () => {
    answers({ "D-T50m": "Merge" });
    on(BRANCH, () => commit("more.txt", "T50: slipped in"));
    refused(/has moved since its head was recorded/);
    write(`${state}/reviewed.json`, { [BRANCH]: { head: git("rev-parse", BRANCH).trim() } });
    const r = merge();
    expect(r.code, r.err).toBe(0);
    expect(inMain(BRANCH)).toBe(true);
  });

  it("a review's Merge as is merges nothing by itself", () => {
    onQueue({ decide: [decide("D-T50m", BRANCH, { sendBack: true, options: ["Send it back: the dock", "Merge as is, gaps listed", "Stop"] })] });
    answers({ "D-T50m": "Merge as is, gaps listed" });
    refused(/a review's send-back question/);
  });

  it("a stacked card waits for its base's own approval, then merges it first", () => {
    git("branch", TOP, BRANCH);
    on(TOP, () => commit("top.txt", "T51: the top"));
    git("config", `branch.${TOP}.ringmasterBase`, BRANCH);
    onQueue({ decide: [decide("D-T50m", BRANCH), decide("D-T51m", TOP)] });
    for (const given of [{}, { "D-T50m": "Hold" }]) {
      answers({ ...given, "D-T51m": "Merge" });
      const r = run("merge.mjs", [TOP, "D-T51m"]);
      expect(r.code).toBe(1);
      expect(r.err).toContain(`stacked on ${BRANCH}`);
    }
    answers({ "D-T50m": "Merge", "D-T51m": "Merge" });
    const r = run("merge.mjs", [TOP, "D-T51m"]);
    expect(r.code, r.err).toBe(0);
    expect(inMain(TOP)).toBe(true);
  });
});

describe("a look's Good", () => {
  /** A PNG of stripes, not one colour, in the size every shot here has. */
  function picture(name: string) {
    const W = 40, H = 40, table = (b: Buffer) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
    const chunk = (kind: string, body: Buffer) => { const at = Buffer.concat([Buffer.from(kind, "ascii"), body]), n = Buffer.alloc(8); n.writeUInt32BE(body.length); n.writeUInt32BE(table(at), 4); return Buffer.concat([n.subarray(0, 4), at, n.subarray(4)]); };
    const top = Buffer.alloc(13); top.writeUInt32BE(W, 0); top.writeUInt32BE(H, 4); top[8] = 8; top[9] = 6;
    const rows = Buffer.concat(Array.from({ length: H }, (_, y) => Buffer.concat([Buffer.from([0]), ...Array.from({ length: W }, (_, x) => Buffer.from([x * 6, y * 6, (x % 4) * 60, 255]))])));
    fs.mkdirSync(`${repo}/shots`, { recursive: true });
    fs.writeFileSync(`${repo}/shots/${name}`, Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", top), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]));
  }
  const looks = () => read(data("decisions.json")).look;
  const good = () => { answers({ L1: "Good" }); write(`${state}/parked-answers.json`, { L1: { text: "Good", why: "conflict" } }); };
  const passed = () => write(`${state}/reviewed.json`, { [BRANCH]: { head: git("rev-parse", BRANCH).trim() } });
  const gate = () => {
    const r = run("../test/helpers/call.mjs", [`${CORE}/looks.mjs`, "gateFailures", JSON.stringify([{ look: looks() }, { root: repo, state, seen: `${state}/look-screenshots.json` }])]);
    expect(r.code, r.err).toBe(0);
    return JSON.parse(r.out);
  };
  const retake = () => run("looks.mjs", ["add", "{}", "--capture", "shots/new.png", "--retake", "L1"]);
  beforeEach(() => {
    onQueue({}); picture("row-before.png"); picture("row-after.png");
    const r = run("looks.mjs", ["add", JSON.stringify({ id: "L1", what: "the row", branch: BRANCH, kind: "feature" }), "--capture", "shots/row-after.png"]);
    expect(r.code, r.err).toBe(0);
  });

  it("excuses a stale look while its branch waits for a fix, and nothing else does", () => {
    on(BRANCH, () => commit("fix.txt", "T50: the fix"));
    expect(gate().L1).toMatch(/^stale:/);
    good();
    expect(gate()).toEqual({});
    answers({ L1: "Needs work: the row" });
    expect(gate().L1).toMatch(/^stale:/);
  });

  it("is kept by a retake over a reviewed fix, and not over one nobody reviewed, or with no Good", () => {
    on(BRANCH, () => commit("fix.txt", "T50: the fix")); picture("new.png");
    passed();
    expect(retake().err).toContain("needs a bare Good");
    good(); write(`${state}/reviewed.json`, {});
    expect(retake().err).toContain("moved beyond merges of main");
    passed();
    const r = retake();
    expect(r.code, r.err).toBe(0);
    expect(looks()[0].screenshot).toBe("shots/new.png");
  });
});
