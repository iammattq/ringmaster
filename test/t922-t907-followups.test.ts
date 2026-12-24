// T922: the three minor points T907's last safety round left open (D-T907m2). One describe per finding.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { captureLimit } from "../core/capture-limit.mjs";
import { CORE, PM, data, env, repo, state, write } from "./helpers/harness";

const jsonl = (file: string) => { try { return fs.readFileSync(data(file), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const reply = (...a: string[]) => spawnSync("node", [CORE + "/reply.mjs", "--back", "--why", "designer", ...a], { env: env(PM), encoding: "utf8", cwd: repo });
const sentTo = (who: string) => jsonl(`inbox/${who}.jsonl`).filter(l => l.back);
const backs = () => jsonl("metrics/events.jsonl").filter(e => e.kind === "back");
const sessions = (last: object) => write(state + "/sessions.json", { members: [], last });
const note = (id: string, text: string) => write(data(`card-chats/${id}.jsonl`), JSON.stringify({ at: "2026-12-05T14:01:00.000Z", from: "note", text, status: "held", member: "eng2" }) + "\n");
const status = (id: string) => jsonl(`card-chats/${id}.jsonl`)[0].status;

describe("finding 3: --card with --branch can't take a card another branch holds", () => {
  const refused = (r: ReturnType<typeof reply>, on: string) => {
    expect([r.status, r.stderr]).toEqual([2, expect.stringMatching(new RegExp(`--card T7.*${on}.*Nothing recorded`))]);
    expect([sentTo("eng5"), backs(), status("T7")]).toEqual([[], [], "held"]);
  };
  beforeEach(() => note("T7", "thicker"));
  it("T7 on another member's branch is refused, its held notes unsent", () => {
    sessions({ eng5: { branch: "odd-name", task: "-" }, eng2: { branch: "feature/t7-x", task: "-" } });
    refused(reply("--branch", "odd-name", "--card", "T7", "eng5", "make it taller"), "feature/t7-x");
  });
  it("so is one held on a branch whose name has no code, by its brief", () => {
    sessions({ eng5: { branch: "odd-name", task: "-" }, eng2: { branch: "odd-two", task: "private/tasks/T7-x.md" } });
    refused(reply("--branch", "odd-name", "--card", "T7", "eng5", "make it taller"), "odd-two");
  });
  it("a card no other branch holds still goes, with its notes, and so does one the given branch's brief names", () => {
    sessions({ eng5: { branch: "odd-name", task: "-" } });
    reply("--branch", "odd-name", "--card", "T7", "eng5", "make it taller");
    expect([sentTo("eng5").map(l => l.text), status("T7")]).toEqual([[expect.stringContaining("card chat: thicker")], "sent"]);
    // the card's old branch is on record too
    sessions({ eng5: { branch: "odd-name", task: "private/tasks/T7-x.md" }, eng2: { branch: "feature/t7-old", task: "-" } });
    reply("--branch", "odd-name", "--card", "T7", "eng5", "and wider");
    expect(backs().map(e => [e.code, e.branch])).toEqual([["T7", "odd-name"], ["T7", "odd-name"]]);
  });
});

describe("finding 1: a brief that can't be read safely still asks for the report", () => {
  let tree: string;
  const check = () => { const r = spawnSync("node", [CORE + "/self-review.mjs", "check", "T7", tree], { env: env(), encoding: "utf8", cwd: repo }); return r.stdout; };
  beforeEach(() => { tree = repo + "-t7"; fs.mkdirSync(data("tasks"), { recursive: true }); fs.mkdirSync(tree, { recursive: true }); });
  it("a linked brief, its target there or not", () => {
    const outside = state + "/outside/brief.md";
    write(outside, "# T7: secret words\n");
    for (const to of [outside, state + "/outside/gone.md"]) {
      fs.rmSync(data("tasks/T7-the-thing.md"), { force: true });
      fs.symlinkSync(to, data("tasks/T7-the-thing.md"));
      expect([to, check()]).toEqual([to, expect.stringMatching(/^refuse: T7 has no report at /)]);
      expect(check()).not.toContain("secret");
    }
  });
  it("a linked brief in the member's own copy", () => {
    write(state + "/outside/brief.md", "# T7\n");
    fs.mkdirSync(tree + "/.ringmaster/tasks", { recursive: true });
    fs.symlinkSync(state + "/outside/brief.md", tree + "/.ringmaster/tasks/T7-the-thing.md");
    expect(check()).toMatch(/^refuse: T7 has no report at /);
  });
  it("with its report it passes, and a card with no brief by that name is still skipped", () => {
    expect(check()).toMatch(/^skip: T7 has no brief/);
    write(data("tasks/T70-other.md"), "# T70\n");
    expect(check()).toMatch(/^skip: T7 has no brief/);
    fs.symlinkSync(state + "/outside/gone.md", data("tasks/T7-the-thing.md"));
    write(data("tasks/reports/T7.md"), "# T7\n\n## Self-review\nAll three yes.\n");
    expect(check()).toMatch(/^pass: /);
  });
});

describe("finding 6: one card's notes give no pictures to another in the same send-back", () => {
  const limits = () => ["T6", "T7"].map(c => captureLimit(c, data("")).limit);
  beforeEach(() => sessions({ eng2: { branch: "fix/t6-t7", task: "-" } }));
  it("T6's note asking for 48 frames is T6's alone, and both are delivered", () => {
    note("T6", "Retake 48 frames"); note("T7", "thicker");
    reply("eng2", "T6, T7: fix the ring");
    expect(limits()).toEqual([48, 8]);
    expect(sentTo("eng2").map(l => l.text)).toEqual([expect.stringMatching(/^T6, T7: fix the ring\n\n[^]*Retake 48 frames\n\n[^]*thicker$/)]);
  });
  it("what the shared text asks for is still both cards', beside each one's own notes", () => {
    note("T6", "Retake 30 frames"); note("T7", "Retake 20 frames");
    reply("eng2", "T6, T7: Retake 12 frames");
    expect(limits()).toEqual([30, 20]);
    reply("eng2", "T6, T7: Retake 12 frames");
    expect(limits()).toEqual([12, 12]);
  });
  it("a note on the second card alone is its own", () => {
    note("T7", "Retake 48 frames");
    reply("eng2", "T6, T7: fix the ring");
    expect(limits()).toEqual([8, 48]);
  });
});
