// T452: `ringmaster reply --wake` sends the designer's held card-chat notes (the board's Wake, core/card-note.mjs): a
// running member gets the line through its mailbox; an exited one has its conversation for the card's branch resumed as
// `--back` does, but with no back:true and no back event. And `reply --back` on a card's branch folds that card's held
// notes into its text and marks them sent. A pool member's slot runs a stub Claude (test/helpers/slot.ts).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ROOT, dir, env, put, json, until, runs, repo, state, slots } from "./helpers/slot";

const BRIEF = (id: string) => `# ${id}\n\nTarget: x\n\nDone = y\n\nStop if: z\n\nSettled: none\n`;
const gitR = (...a: string[]) => spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
const team = (branch: string, brief: string) => spawnSync(ROOT + "/bin/ringmaster", ["team", "eng1", branch, brief], { env: env({ SLOT_CHECK_S: "1" }), encoding: "utf8" });
const reply = (...a: string[]) => spawnSync(ROOT + "/bin/ringmaster", ["reply", ...a], { env: env(), encoding: "utf8" });
const inboxLines = () => fs.readFileSync(`${repo}/docs/inbox/eng1.jsonl`, "utf8").trim().split("\n").map(l => JSON.parse(l));
const events = () => { try { return fs.readFileSync(`${repo}/docs/metrics/events.jsonl`, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const chat = () => `${repo}/docs/card-chats/T1.jsonl`;
const thread = () => fs.readFileSync(chat(), "utf8").trim().split("\n").map(l => JSON.parse(l));
const NOTES = "The designer's notes from T1's card chat:\n- thicker\n- and cream";

beforeEach(() => {
  fs.mkdirSync(repo, { recursive: true });
  gitR("init", "-q", "-b", "main");
  put(repo + "/.gitignore", "docs/\n");
  gitR("add", "-A"); gitR("commit", "-q", "-m", "x");
  put(`${repo}/docs/tasks/T1-a.md`, BRIEF("T1-a"));
  put(`${repo}/docs/taken.json`, [{ id: "T1", text: "a", at: "2026-12-05T10:00:00.000Z" }]);
  put(repo + "/docs/team-status.json", { updated: "x", people: [], done: [] });
  put(dir + "/term", `#!/bin/sh\necho "$*" >> ${dir}/opens\nexec "$@" >> ${dir}/term.out 2>&1\n`);
  fs.chmodSync(dir + "/term", 0o755);
  put(dir + "/machine.json", { terminal: dir + "/term" });
});
afterEach(() => { const s = json(`${slots}/eng1.state.json`); if (s?.loop) try { process.kill(s.loop, "SIGKILL"); } catch {} });

/** eng1 runs T1 on t1-a in its slot; returns its conversation id. */
async function started() {
  const t = team("t1-a", "tasks/T1-a.md");
  expect(t.status, t.stderr).toBe(0);
  await until(() => runs().length === 1, "the stub to start T1");
  return json(state + "/sessions.json").last.eng1.session as string;
}
/** …then reports done and exits. */
async function exited() {
  const sid = await started();
  fs.appendFileSync(`${repo}/docs/inbox/eng1.jsonl`, JSON.stringify({ at: new Date().toISOString(), kind: "done", text: "T1 landed", branch: "t1-a" }) + "\n");
  put(`${dir}/release-${runs()[0].pid}`, "");
  await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
  return sid;
}

describe("reply --wake (T452)", () => {
  it("a running member gets the notes through its mailbox: nothing resumed, no back:true, no back event", async () => {
    await started();
    const r = reply("--wake", "--branch", "t1-a", "eng1", NOTES);
    expect(r.status, r.stderr).toBe(0);
    expect(inboxLines().at(-1)).toMatchObject({ kind: "answer", text: NOTES, wake: true, cardNote: true, branch: "t1-a" });
    expect(inboxLines().at(-1).back).toBeUndefined();
    expect(events().some(e => e.kind === "back")).toBe(false);
    expect(runs()).toHaveLength(1);
    put(`${dir}/release-${runs()[0].pid}`, "");
  }, 30_000);

  it("an exited member's conversation for the card's branch resumes with the notes as its prompt, not as a send-back", async () => {
    const sid = await exited();
    const r = reply("--wake", "--branch", "t1-a", "eng1", NOTES);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("its conversation for t1-a resumes in its slot window with the designer's notes");
    await until(() => runs().length === 2, "the stub to resume");
    expect(runs()[1].args).toContain(`--resume ${sid}`);
    expect(runs()[1].args).toContain(`The designer's notes from the card chat (ringmaster reply --wake):\n\n${NOTES}\n\nAct on them in this same task, on t1-a`);
    expect(runs()[1].args).not.toContain("sends your work back");
    const wakeLine = inboxLines().find(l => l.wake);
    expect(wakeLine).toMatchObject({ kind: "answer", text: NOTES, branch: "t1-a" });
    expect(wakeLine.back).toBeUndefined();
    expect(events().some(e => e.kind === "back")).toBe(false);
    put(`${dir}/release-${runs()[1].pid}`, "");
  }, 30_000);

  it("goes alone, not with --back or --stop", () => {
    expect(reply("--wake", "--back", "--why", "review", "--class", "requirement", "eng1", NOTES).status).toBe(2);
    expect(reply("--wake", "--stop", "eng1", NOTES).status).toBe(2);
    const asker = reply("--wake", "asker", NOTES);
    expect(asker.status).toBe(2);
    expect(asker.stderr).toContain("--wake is for a member");
  });
});

describe("held notes ride a send-back (T452 step 6)", () => {
  it("reply --back on the card's branch adds the held notes to its text and marks them sent by back", async () => {
    const sid = await exited();
    put(chat(), [
      { at: "2026-12-05T14:00:00.000Z", from: "you", text: "thicker?" },
      { at: "2026-12-05T14:01:00.000Z", from: "note", text: "thicker", status: "held", member: "eng1" },
      { at: "2026-12-05T14:02:00.000Z", from: "note", text: "a sent one", status: "sent", member: "eng1", via: "send" },
      { at: "2026-12-05T14:03:00.000Z", from: "note", text: "and cream", status: "held", member: "eng1", scope: true },
    ].map(l => JSON.stringify(l)).join("\n") + "\n");
    const r = reply("--back", "--why", "review", "--class", "requirement", "--blocks", "it fails", "eng1", "the test fails");
    expect(r.status, r.stderr).toBe(0);
    const text = "the test fails\n\nThe designer's notes from T1's card chat:\n- thicker\n- and cream (this changes the brief: the PM updates it)";
    expect(inboxLines().find(l => l.back)).toMatchObject({ text, branch: "t1-a" });
    await until(() => runs().length === 2, "the stub to resume");
    expect(runs()[1].args).toContain(`--resume ${sid}`);
    expect(runs()[1].args).toContain(text);
    const notes = thread().filter(l => l.from === "note");
    expect(notes.map(l => [l.text, l.status, l.via])).toEqual([["thicker", "sent", "back"], ["a sent one", "sent", "send"], ["and cream", "sent", "back"]]);
    put(`${dir}/release-${runs()[1].pid}`, "");
  }, 30_000);
});
