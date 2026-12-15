import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, expect, it } from "vitest";
import { CORE, data, dir, env, inbox, read, repo, say, state, tree, write } from "./helpers/agy-member";

const previous = "feature/t234-old", current = "feature/t235-x";
const slot = () => state + "/slots/eng2.json";
const notes = () => state + "/member-notes/eng2.json";
const git = (...args: string[]) => execFileSync("git", ["-C", tree, ...args], { env: env(), encoding: "utf8" }).trim();
const reply = (text: string, ...flags: string[]) => spawnSync("node",
  [CORE + "/reply.mjs", "--back", "--why", "designer", ...flags, "eng2", text],
  { cwd: repo, env: env(), encoding: "utf8" });

beforeEach(() => {
  // A free slot with two recorded conversations. Only the older card reached done.
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", pool: 2 });
  write(dir + "/machine.json", { terminal: "/bin/false" });
  const stat = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8");
  write(state + "/slots/eng2.state.json", { loop: process.pid, start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19], state: "free", since: 1 });
  const reg = read(state + "/sessions.json");
  reg.members = [{ name: "eng2", unit: "u", tree, slot: true, started: 1 }];
  reg.history = { eng2: [{ session: "conv-old", branch: previous, task: "tasks/T234-old.md", at: 0, agent: "agy" }] };
  write(state + "/sessions.json", reg);
  write(data("tasks/T234-old.md"), "# T234: old\n\nTarget:\n");
  git("branch", previous);
  say("done", "T234 finished", { branch: previous });
  say("blocked", "Waiting for feedback", { branch: current });
});

it("refuses an unnamed send-back before recording or resuming the older card", () => {
  const before = inbox();
  const r = reply("try again");
  expect(r.status, r.stderr).toBe(2);
  expect(r.stderr).toContain(`eng2 is on ${current} (T235)`);
  expect(r.stderr).toContain(previous);
  expect(r.stderr).toContain(`--branch ${current}`);
  expect(inbox()).toEqual(before);
  expect(fs.existsSync(slot())).toBe(false);
  expect(fs.existsSync(notes())).toBe(false);
});

it.each([
  { name: "explicit branch", text: "try again", flags: ["--branch", current], done: false },
  { name: "leading card", text: "T235 try again", flags: [], done: false },
  { name: "matching done", text: "try again", flags: [], done: true },
])("resumes the current conversation with edits for $name", ({ text, flags, done }) => {
  if (done) say("done", "T235 finished", { branch: current });
  write(tree + "/draft", "keep me");
  const r = reply(text, ...flags);
  expect(r.status, r.stderr).toBe(0);
  expect(read(slot())).toMatchObject({ branch: current, sid: "conv-1" });
  expect(inbox().findLast(line => line.kind === "answer")).toMatchObject({ back: true, branch: current });
  expect(read(notes()).session).toBe("conv-1");
  expect(fs.readFileSync(tree + "/draft", "utf8")).toBe("keep me");
});

it.each(["existing", "new"])("team refuses a dirty switch to a %s branch without marking a resume", kind => {
  if (kind === "new") git("branch", "-d", previous);
  write(tree + "/.gitignore", "modified\n");
  write(tree + "/draft", "keep me");
  const r = reply("try again", "--branch", previous);
  expect(r.status, r.stderr).toBe(1);
  expect(r.stderr).toContain("resuming eng2 failed");
  expect(r.stderr).toContain(`from ${current} to ${previous}`);
  expect(r.stderr).toContain(".gitignore");
  expect(r.stderr).toContain("?? draft");
  expect(git("branch", "--show-current")).toBe(current);
  expect(fs.readFileSync(tree + "/.gitignore", "utf8")).toBe("modified\n");
  expect(fs.readFileSync(tree + "/draft", "utf8")).toBe("keep me");
  expect(inbox().at(-1)).toMatchObject({ kind: "answer", back: true, branch: previous });
  expect(fs.existsSync(slot())).toBe(false);
  expect(fs.existsSync(notes())).toBe(false);
});
