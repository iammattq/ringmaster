// T1086: the whole way of one press, on a scratch board with the real programs. `ringmaster ask` puts a merge question on
// the board, one press on the page answers it with nothing signed, and `ringmaster merge` merges the head it showed; at a
// head that moved since, it refuses. A key is saved, in a file that still has the project's old cut-over in it.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { CORE, PM, ROOT, config, data, dir, env, git, read, repo, state, write } from "./helpers/harness";
import { keyFile, passkey } from "./helpers/passkey";

const BRANCH = "feature/t50-dock";
let board: ChildProcess, at: string;
const keys = () => `${dir}/etc-ringmaster/press-keys.json`;
const run = (script: string, args: string[]) => {
  const git = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const r = spawnSync("node", [`${CORE}/${script}`, ...args], { cwd: repo, encoding: "utf8", env: env({ ...PM, ...git, RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", HEAVY_LOCK_DIR: `${dir}/locks`, NODE_OPTIONS: `--import ${ROOT}/test/helpers/press-keys-hook.mjs`, TEST_PRESS_KEYS: keys() }) });
  return { code: r.status, said: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};
const commit = (file: string) => { git("checkout", "-q", BRANCH); write(path.join(repo, file), "x\n"); git("add", file); git("commit", "-qm", `T50: ${file}`); git("checkout", "-q", "main"); };
const inMain = () => spawnSync("git", ["-C", repo, "merge-base", "--is-ancestor", BRANCH, "main"]).status === 0;
const presses = () => fs.readFileSync(data("answer-presses.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));

beforeEach(async () => {
  config({ suite: "true" });
  write(`${dir}/machine.json`, { designer: "Sam", projects: [repo] });
  keyFile(dir, { keys: [passkey().entry], cutover: { [repo]: "2026-01-01T00:00:00Z" } });
  git("init", "-q", "-b", "main"); write(path.join(repo, ".gitignore"), ".ringmaster/\n"); git("add", ".gitignore"); git("commit", "-qm", "start"); git("branch", BRANCH);
  commit("dock.txt");
  at = await new Promise((resolve, reject) => {
    board = spawn("node", [`${ROOT}/test/helpers/keyed-board.mjs`, keys()], { env: env({ RINGMASTER_STATE_ROOT: path.dirname(state), RINGMASTER_BOARD_DIST: `${dir}/dist` }), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    for (const s of [board.stdout!, board.stderr!]) s.on("data", d => { out += d; const m = /http:\/\/localhost:\d+/.exec(out); if (m) resolve(m[0]); });
    board.on("exit", code => reject(new Error(`the board exited ${code}: ${out}`)));
  });
});
afterEach(async () => { if (board.exitCode === null) await new Promise(r => { board.once("exit", r); board.kill(); }); });

/** Opens the page's socket, for the key the board sends it: what makes a press the page's own. */
const page = () => new Promise<{ key: string; close: () => void }>((resolve, reject) => {
  const headers = { origin: at, connection: "Upgrade", upgrade: "websocket", "sec-websocket-key": crypto.randomBytes(16).toString("base64"), "sec-websocket-version": "13" };
  const r = http.request(`${at}/api/live?project=proj`, { headers });
  r.on("upgrade", (_res, socket, first) => {
    let all = first.toString("latin1");
    const look = () => { const m = /"key":"([^"]+)"/.exec(all); if (m) resolve({ key: m[1]!, close: () => socket.destroy() }); };
    socket.on("data", d => { all += d.toString("latin1"); look(); }); socket.on("error", () => {}); look();
  });
  r.on("response", res => reject(new Error(`no socket: ${res.statusCode}`))); r.on("error", reject); r.end();
});

/** Asks to merge the branch, and presses Merge on what the board then shows. */
async function askAndPress() {
  const asked = run("ask.mjs", [JSON.stringify({ id: "D-T50m", title: "Merge the dock?", q: "It passed its review.", kind: "feature", branch: BRANCH, options: ["Merge", "Hold"], rec: "Merge", newBecause: "the dock is new work" })]);
  expect(asked.code, asked.said).toBe(0);
  const open = await page(), api = `${at}/api`, shown = await (await fetch(`${api}/state?project=proj`)).json();
  const r = await fetch(`${api}/action?project=proj`, { method: "POST", headers: { "content-type": "application/json", origin: at, "x-board-key": open.key }, body: JSON.stringify({ kind: "answer", id: "D-T50m", text: "Merge", rev: shown.cardRevs["D-T50m"] }) });
  open.close();
  expect([r.status, (await r.json()).error]).toEqual([200, undefined]);
  expect(read(data("decisions-answers.json"))).toEqual({ "D-T50m": "Merge" });
  expect(fs.readFileSync(data("bell.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l))).toMatchObject([{ id: "D-T50m", text: "Merge", designer: true }]);
  expect(presses().map(p => [p.status, "signed" in p])).toEqual([["received", false], ["accepted", false]]);
}

it("a merge question answered with one press merges, at the head it showed", async () => {
  await askAndPress();
  const r = run("merge.mjs", [BRANCH, "D-T50m"]);
  expect(r.code, r.said).toBe(0);
  expect(inMain()).toBe(true);
  expect(fs.existsSync(`${state}/press-misses.jsonl`)).toBe(false);
}, 60_000);

it("the same press merges nothing once the branch has moved", async () => {
  await askAndPress();
  const main = git("rev-parse", "main");
  commit("slipped-in.txt");
  const r = run("merge.mjs", [BRANCH, "D-T50m"]);
  expect(r.code).toBe(1);
  expect(r.said).toMatch(/has moved since its head was recorded/);
  expect([inMain(), git("rev-parse", "main")]).toEqual([false, main]);
  expect(read(data("decisions.json")).decide).toHaveLength(1);
}, 60_000);
