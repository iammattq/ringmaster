// T896: two queue commands can't overwrite each other. `ringmaster next`, the board's presses and the harness's own
// writes each read next.json, taken.json or todo.json whole and write it whole; one shared lock (queue-lib.mjs
// withQueueLock) is held from the read to the write, and a move between two files is one hold.
// Every script here runs with a preload (`hook`) on node:fs: it runs a rival write between the script's read and its
// write (or as `ringmaster next` goes to take the lock, all its first checks made), or notes whether the lock was held at
// each write of the three files and at the read before it, and at each bell line of a queued card.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { cardDigest } from "../core/pm-config.mjs";
import { CORE, PM, data, dir, env, git, read, repo, state, write } from "./helpers/harness";

type Card = { id: string; text: string; at?: string; category?: string; hold?: { reason: string }; closed?: unknown; finished?: unknown };
type Ran = { code: number | null; out: string; err: string };
const T = 60_000;
const BUSY = "The queue is busy, try again";
const cards = (f: string) => read(data(f)) as Card[];
const ids = (f: string) => cards(f).map(x => x.id);
const card = (f: string, id: string) => cards(f).find(x => x.id === id);

const HOOK = `
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
const { T896_ON: on, T896_FILE: file, T896_RIVAL: rival, T896_OUT: out, T896_DATA: data } = process.env;
const readFile = fs.readFileSync, rename = fs.renameSync, append = fs.appendFileSync, exists = fs.existsSync, open = fs.openSync;
const env = { ...process.env, NODE_OPTIONS: "", T896_ON: "" };
const fire = () => {
  if (exists(out)) return;
  append(out, "");
  const r = spawnSync("node", JSON.parse(rival), { encoding: "utf8", env });
  append(out, JSON.stringify({ code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }));
};
// (flock would make a missing lock folder as a file)
const held = () => exists(data + "/.queue-lock") && spawnSync("flock", ["-n", "-E", "75", data + "/.queue-lock", "true"], { stdio: "ignore" }).status === 75;
const queue = (f) => typeof f === "string" && path.dirname(path.resolve(f)) === data && ["next.json", "taken.json", "todo.json"].includes(path.basename(f)) ? path.basename(f) : "";
const reads = {};
fs.readFileSync = function (f, ...a) {
  if (on === "watch" && queue(f)) reads[queue(f)] = held();
  const v = readFile.call(fs, f, ...a);
  if (on === "read" && queue(f) === file) fire();
  return v;
};
fs.renameSync = function (from, to) {
  if (on === "write" && queue(to) === file) fire();
  if (on === "watch" && queue(to)) append(out, JSON.stringify({ file: queue(to), write: held(), read: reads[queue(to)] ?? null }) + "\\n");
  return rename.call(fs, from, to);
};
fs.openSync = function (f, ...a) {
  if (f === data + "/.queue-lock" && (on === "first lock" || (on === "lock" && /at locked .*next\\.mjs/.test(new Error().stack)))) fire();
  return open.call(fs, f, ...a);
};
fs.appendFileSync = function (f, text, ...a) {
  if (on === "watch" && path.basename(String(f)) === "bell.jsonl" && String(text).includes('"kind":"next"')) append(out, JSON.stringify({ file: "bell.jsonl", write: held(), read: true }) + "\\n");
  return append.call(fs, f, text, ...a);
};
`;
const extra = () => ({ ...PM, RINGMASTER_ASKER: "off", RINGMASTER_SORTER: "off", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" });
const node = (args: string[], more: Record<string, string> = {}): Ran => {
  const r = spawnSync("node", args, { env: env({ ...extra(), ...more }), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
};
/** node(), not waited for: several at once. */
const nodeAsync = (args: string[]) => new Promise<Ran>(res => {
  const c = spawn("node", args, { env: env(extra()), cwd: repo, stdio: ["ignore", "pipe", "pipe"] });
  let out = "", err = "";
  c.stdout.on("data", d => (out += d)); c.stderr.on("data", d => (err += d));
  c.on("close", code => res({ code, out: out.trim(), err: err.trim() }));
});
/** What to run: `ringmaster next …`, a board press, or a line of code with `p` the project's paths. */
const next = (...args: string[]) => [`${CORE}/next.mjs`, ...args];
const press = (a: Record<string, unknown>) => [`${dir}/press.mjs`, JSON.stringify(a)];
const code = (js: string) => ["--input-type=module", "-e", `import { projectPaths } from "${CORE}/paths.mjs"; import { writeJson } from "${CORE}/queue-lib.mjs"; const p = projectPaths(${JSON.stringify(repo)}); ${js}`];

/** Runs `main` with `rival` run whole between its first read of `file` and what follows ("read"), or just before its write
 *  of it ("write"), or as `ringmaster next` goes to take the lock for its own change ("lock"), or as anything first does
 *  ("first lock"). */
function race(on: "read" | "write" | "lock" | "first lock", file: string, main: string[], rival: string[]) {
  const out = `${dir}/rival.json`;
  fs.rmSync(out, { force: true });
  const r = node(main, { NODE_OPTIONS: `--import=${dir}/hook.mjs`, T896_ON: on, T896_FILE: file, T896_RIVAL: JSON.stringify(rival), T896_OUT: out, T896_DATA: data("").replace(/\/$/, "") });
  expect(fs.existsSync(out), `the rival never ran: ${r.err}`).toBe(true);
  return { main: r, rival: read(out) as Ran };
}
const landed = (r: Ran) => r.code === 0 && !r.out.includes(BUSY);
const refused = (r: Ran) => (r.out + r.err).includes(BUSY);
/** Runs `main` and returns the files it wrote, each write and the read before it under the lock, and whether it rang a
 *  queued card's bell line (under the lock too, so `next unqueue` never finds a card whose line is still to come). */
function watched(main: string[], more: Record<string, string> = {}) {
  const out = `${dir}/writes.jsonl`;
  fs.rmSync(out, { force: true });
  const r = node(main, { ...more, NODE_OPTIONS: `--import=${dir}/hook.mjs`, T896_ON: "watch", T896_OUT: out, T896_DATA: data("").replace(/\/$/, "") });
  expect(r.code, r.err).toBe(0);
  const writes = fs.existsSync(out) ? fs.readFileSync(out, "utf8").trim().split("\n").map(l => JSON.parse(l) as { file: string; write: boolean; read: boolean }) : [];
  expect(writes.filter(w => !w.write || !w.read), "written, or read for the write, outside the lock").toEqual([]);
  const files = [...new Set(writes.map(w => w.file))].sort();
  return { r, files: files.filter(f => f !== "bell.jsonl"), rang: files.includes("bell.jsonl") };
}
/** Another process holding the queue's lock until `free`. */
async function holder() {
  const c = spawn("node", ["--input-type=module", "-e", `import { withQueueLock } from "${CORE}/queue-lib.mjs"; withQueueLock(${JSON.stringify(data(""))}, () => { process.stdout.write("held"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000); });`], { env: env(), stdio: ["ignore", "pipe", "pipe"] });
  await new Promise<void>((res, rej) => { c.stdout.once("data", () => res()); c.once("exit", () => rej(new Error("the holder ended"))); });
  return { kill: () => new Promise<void>(res => { c.once("exit", () => res()); c.kill("SIGKILL"); }) };
}

const at = "2026-12-23T10:00:00.000Z";
beforeEach(() => {
  write(`${dir}/hook.mjs`, HOOK);
  write(`${dir}/press.mjs`, `import { apply, setAskerStarter } from "${CORE}/board/actions.mjs"; setAskerStarter(() => {}); process.stdout.write(apply(process.env.RINGMASTER_PROJECT, JSON.parse(process.argv[2]), { designer: true }));`);
  write(`${dir}/machine.json`, { projects: [], previewsDir: `${dir}/previews` });
  write(data("next.json"), [{ id: "T1", text: "one", at, category: "fix" }, { id: "T2", text: "two", at, category: "fix", hold: { reason: "wait", at } }]);
  write(data("todo.json"), [{ id: "T3", text: "three", at }, { id: "T4", text: "four", at }]);
  write(data("taken.json"), [{ id: "T8", text: "eight", at, category: "fix", tier: "L" }, { id: "T9", text: "nine", at, category: "fix", tier: "L" }]);
  write(data("board-ids.json"), { last: { T: 9, Q: 1, F: 0 }, queued: {}, done: {} });
  for (const id of ["T1", "T2", "T11"]) write(data(`tasks/${id}-x.md`), `# ${id}: x\n`);
});

describe("a write made between another's read and its write", () => {
  it("next hold: a board press meanwhile is kept, and so is the hold", () => {
    const { main, rival } = race("read", "next.json", next("hold", "T1", "after the look"), press({ kind: "task", text: "rival" }));
    expect(main.code, main.err).toBe(0);
    expect(landed(rival), rival.err).toBe(true);
    expect(card("next.json", "T1")?.hold?.reason).toBe("after the look");
    expect(cards("next.json").map(x => x.text)).toEqual(["one", "two", "rival"]);
  }, T);
  it("next hold: a press at its write is told the queue is busy, never lost", () => {
    const { main, rival } = race("write", "next.json", next("hold", "T1", "after the look"), press({ kind: "task", text: "rival" }));
    expect(main.code, main.err).toBe(0);
    expect(rival.out).toBe(BUSY);
    expect(cards("next.json").map(x => x.text)).toEqual(["one", "two"]);
    expect(card("next.json", "T1")?.hold?.reason).toBe("after the look");
  }, T);
  it("next take: a board press meanwhile is kept, and the card moves", () => {
    const { main, rival } = race("read", "next.json", next("take", "T1"), press({ kind: "task", text: "rival" }));
    expect(main.code, main.err).toBe(0);
    expect(landed(rival), rival.err).toBe(true);
    expect(cards("next.json").map(x => x.text)).toEqual(["two", "rival"]);
    expect(ids("taken.json")).toEqual(["T8", "T9", "T1"]);
  }, T);
  it("next take: a press between its two files (a category on a taken card) is refused or kept", () => {
    const { main, rival } = race("write", "taken.json", next("take", "T1"), press({ kind: "category", id: "T9", category: "feature" }));
    expect(main.code, main.err).toBe(0);
    expect(refused(rival) || card("taken.json", "T9")?.category === "feature", "the press was lost").toBe(true);
    expect(ids("next.json")).toEqual(["T2"]);
    expect(ids("taken.json")).toEqual(["T8", "T9", "T1"]);
  }, T);
  it("next take: the board parks that very card meanwhile: the take refuses, and the card is in one list", () => {
    const { main, rival } = race("read", "next.json", next("take", "T1"), press({ kind: "unqueue", id: "T1" }));
    expect(landed(rival), rival.err).toBe(true);
    expect(main.code).toBe(1);
    expect(main.err).toContain("T1 came off the queue meanwhile");
    expect(ids("next.json")).toEqual(["T2"]);
    expect(ids("taken.json")).toEqual(["T8", "T9"]);
    expect(ids("todo.json")).toEqual(["T3", "T4", "T1"]);
  }, T);
  it("a board press: a command at its write is refused, never lost (one file)", () => {
    const { main, rival } = race("write", "next.json", press({ kind: "nudge", id: "T2" }), next("hold", "T1", "after the look"));
    expect(main).toMatchObject({ code: 0, out: "" });
    expect(refused(rival) || !!card("next.json", "T1")?.hold, "the hold was lost").toBe(true);
    if (refused(rival)) { expect(rival.code).toBe(1); expect(rival.err).toBe(`ringmaster next: ${BUSY}`); }
    expect(ids("next.json")).toEqual(["T2", "T1"]);
  }, T);
  it("Park on the board: a take of that card between its two files never leaves it in two lists", () => {
    const { main, rival } = race("write", "next.json", press({ kind: "unqueue", id: "T1" }), next("take", "T1"));
    expect(main).toMatchObject({ code: 0, out: "" });
    expect(refused(rival), "the take ran inside the press").toBe(true);
    expect([...ids("next.json"), ...ids("todo.json"), ...ids("taken.json")].filter(x => x === "T1")).toHaveLength(1);
  }, T);
  it("next take --tier H: another H take just before its lock leaves this card held, not taken", () => {
    write(data("next.json"), [{ id: "T1", text: "one", at, category: "harness" }, { id: "T2", text: "two", at, category: "harness" }]);
    const { main, rival } = race("lock", "", next("take", "T1", "--tier", "H"), next("take", "T2", "--tier", "H"));
    expect(rival.code, rival.err).toBe(0);
    expect(ids("taken.json")).toEqual(["T8", "T9", "T2"]);
    expect(main.code).toBe(1);
    expect(main.err).toContain(`T2 ("two") is the unmerged harness card`);
    expect(ids("next.json")).toEqual(["T1"]);
    expect(card("next.json", "T1")?.hold?.reason).toContain("after T2");
  }, T);
  it("next unqueue without --answer: a card that turns out to be the designer's just before its lock stays", () => {
    write(`${dir}/machine.json`, { projects: [repo], previewsDir: `${dir}/previews` });
    const ring = code(`const { bell } = await import("${CORE}/board/actions.mjs"); bell(p, { kind: "next", text: "one", id: "T1" });`);
    const { main, rival } = race("lock", "", next("unqueue", "T1", "why"), ring);
    expect(rival.code, rival.err).toBe(0);
    expect(main.code).toBe(2);
    expect(main.err).toContain("T1 is a card the designer queued");
    expect(ids("next.json")).toEqual(["T1", "T2"]);
    expect(fs.existsSync(data("unqueued.json"))).toBe(false);
  }, T);
  it("next unqueue: a card taken just before its lock isn't recorded as unqueued too, with an answer or without", () => {
    for (const more of [[], ["--answer", "not now"]]) {
      write(data("next.json"), [{ id: "T1", text: "one", at, category: "fix" }]);
      write(data("taken.json"), []);
      const { main, rival } = race("lock", "", next("unqueue", "T1", "why", ...more), next("take", "T1"));
      expect(rival.code, rival.err).toBe(0);
      expect(main.code).toBe(1);
      expect(main.err).toContain(`T1 came off the queue meanwhile: ${more.length ? "the answer is on the board, nothing else changed" : "nothing changed"}`);
      expect(ids("taken.json")).toEqual(["T1"]);
      expect(fs.existsSync(data("unqueued.json"))).toBe(false);
    }
  }, T);
  it("next unqueue without --answer: a bell log that can't be read or parsed refuses, at the first check and under the lock", () => {
    const bell = data("bell.jsonl"), torn = '{"v":1,"kind":"next","text":"one","id":"T1"\n';
    const stays = (r: Ran, why: string) => {
      expect(r.code, r.out).toBe(2);
      expect(r.err).toContain("can't tell whether T1 is a card the designer queued");
      expect(r.err).toContain(why);
      expect(r.err).toContain('--answer "<text>"');
      expect(ids("next.json")).toEqual(["T1", "T2"]);
      expect(fs.existsSync(data("unqueued.json"))).toBe(false);
    };
    write(bell, torn);
    stays(node(next("unqueue", "T1", "why")), "line 1 isn't JSON");
    fs.rmSync(bell);
    stays(race("lock", "", next("unqueue", "T1", "why"), ["-e", `require("node:fs").writeFileSync(${JSON.stringify(bell)}, ${JSON.stringify(torn)})`]).main, "line 1 isn't JSON");
    fs.rmSync(bell);
    fs.mkdirSync(bell);
    stays(node(next("unqueue", "T1", "why")), "can't be read (EISDIR)");
    // an answer needs no check, and a project with no bell yet has nothing the designer queued
    expect(node(next("unqueue", "T1", "why", "--answer", "not now")).code).toBe(0);
    fs.rmdirSync(bell);
    expect(node(next("unqueue", "T2", "why")).code).toBe(0);
  }, T);
  it("next unqueue without --answer: a card the designer queued before the project was registered is theirs, its line in the state folder's bell", () => {
    const refusedAs = (why: string) => {
      const r = node(next("unqueue", "T1", "why"));
      expect(r.code, r.out).toBe(2);
      expect(r.err).toContain(why);
      expect(ids("next.json")).toEqual(["T1", "T2"]);
    };
    const mine = JSON.stringify({ v: 1, at, kind: "next", text: "one", id: "T1" }) + "\n";
    write(`${state}/bell.jsonl`, mine);
    refusedAs("T1 is a card the designer queued");
    // registered since: the board rings the data folder's bell now, and the older line still counts
    write(`${dir}/machine.json`, { projects: [repo], previewsDir: `${dir}/previews` });
    write(data("bell.jsonl"), "");
    refusedAs("T1 is a card the designer queued");
    write(`${state}/bell.jsonl`, "{torn\n");
    refusedAs("can't tell whether T1 is a card the designer queued");
  }, T);
  it("next unqueue --answer: a card changed while the answer waited stays queued, and running it again needs an answer of its own", () => {
    write(`${dir}/machine.json`, { projects: [repo], previewsDir: `${dir}/previews` });
    const answers = () => fs.readFileSync(data("asker-asks.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l) as { text: string; answer: string });
    const apply = `const { apply, bell } = await import("${CORE}/board/actions.mjs"); const go = a => { const no = apply(p.project, a, { designer: true }); if (no) throw new Error(no); };`;
    const changes = {
      "its words, on the board": `${apply} go({ kind: "unqueue", id: "T1" }); go({ kind: "edit", id: "T1", text: "one, but bigger" }); go({ kind: "queue", id: "T1" });`,
      "its images alone": `${apply} writeJson(p.next, [{ id: "T1", text: "one", at: "${at}", category: "fix", images: ["images/a.png"] }]); bell(p, { kind: "edit", id: "T1", text: "one", list: "todo" });`,
    };
    for (const [what, js] of Object.entries(changes)) {
      write(data("next.json"), [{ id: "T1", text: "one", at, category: "fix" }]);
      for (const f of ["unqueued.json", "asker-asks.jsonl", "bell.jsonl"]) fs.rmSync(data(f), { force: true });
      const { main, rival } = race("lock", "", next("unqueue", "T1", "why", "--answer", "not now"), code(js));
      expect(rival.code, `${what}: ${rival.err}`).toBe(0);
      expect(main.code, what).toBe(1);
      expect(main.err).toContain("T1 was changed while the answer waited: it stays queued");
      expect(ids("next.json")).toEqual(["T1"]);
      expect(fs.existsSync(data("unqueued.json"))).toBe(false);
      const again = node(next("unqueue", "T1", "why", "--answer", "not this one either"));
      expect(again.code, again.err).toBe(0);
      expect(again.out).not.toContain("answered on the board already");
      expect(answers().map(l => l.answer)).toEqual(["not now", "not this one either"]);
      expect(ids("next.json")).toEqual([]);
    }
  }, T);
  it("next unqueue --answer: images changed between the queue's read and the answer: the rerun doesn't reuse that answer", () => {
    const { main, rival } = race("read", "next.json", next("unqueue", "T1", "why", "--answer", "not now"),
      code(`const { bell } = await import("${CORE}/board/actions.mjs"); const { readJson } = await import("${CORE}/queue-lib.mjs"); const q = readJson(p.next, []); q[0].images = ["images/a.png"]; writeJson(p.next, q); bell(p, { kind: "edit", id: "T1", text: "one", list: "todo" });`));
    expect(rival.code, rival.err).toBe(0);
    expect(main.code, main.out).toBe(1);
    expect(ids("next.json")).toEqual(["T1", "T2"]);
    const again = node(next("unqueue", "T1", "why", "--answer", "not this one either"));
    expect(again.code, again.err).toBe(0);
    expect(again.out).not.toContain("answered on the board already");
    expect(fs.readFileSync(data("asker-asks.jsonl"), "utf8").trim().split("\n").map(l => (JSON.parse(l) as { answer: string }).answer)).toEqual(["not now", "not this one either"]);
  }, T);
  it("next unqueue: the removal is dated when the card comes off, after anything the designer pressed while it waited", () => {
    const pressed = `${dir}/pressed.txt`;
    const { main } = race("lock", "", next("unqueue", "T1", "why"), ["-e", `require("node:fs").writeFileSync(${JSON.stringify(pressed)}, new Date().toISOString())`]);
    expect(main.code, main.err).toBe(0);
    const [off] = read(data("unqueued.json")) as Array<{ unqueued: { at: string } }>;
    expect(Date.parse(off.unqueued.at)).toBeGreaterThanOrEqual(Date.parse(fs.readFileSync(pressed, "utf8")));
  }, T);
  it("next unqueue without --answer: a bell line counts for its own project, and one that can't say whose it is counts too", () => {
    // two unregistered projects of one folder name share the state folder's bell
    const other = `${dir}/other/${repo.split("/").pop()}`, bell = `${state}/bell.jsonl`;
    fs.mkdirSync(other, { recursive: true });
    const rung = (project?: string) => write(bell, JSON.stringify({ v: 1, at, kind: "next", text: "one", id: "T1", ...(project ? { project } : {}) }) + "\n");
    fs.symlinkSync(repo, `${dir}/linked`);
    for (const [what, project] of [["this project", repo], ["this project by a link", `${dir}/linked`], ["an old line naming none", undefined], ["a folder that is gone", `${dir}/moved-away`]] as const) {
      rung(project);
      const r = node(next("unqueue", "T1", "why"));
      expect(r.code, `${what}: ${r.out}`).toBe(2);
      expect(r.err).toContain("T1 is a card the designer queued");
      expect(ids("next.json")).toEqual(["T1", "T2"]);
    }
    rung(other);
    const r = node(next("unqueue", "T1", "why"));
    expect(r.code, r.err).toBe(0);
    expect(ids("next.json")).toEqual(["T2"]);
  }, T);
  it("the board's lines about the queue name their project", () => {
    for (const a of [{ kind: "task", text: "new" }, { kind: "edit", id: "T3", text: "three, bigger" }, { kind: "queue", id: "T3" }, { kind: "start", id: "T4" }, { kind: "move", id: "T3", before: "T1" }, { kind: "unqueue", id: "T3" }])
      expect(node(press(a)), JSON.stringify(a)).toMatchObject({ code: 0, out: "" });
    const lines = fs.readFileSync(`${state}/bell.jsonl`, "utf8").trim().split("\n").map(l => JSON.parse(l) as { kind: string; project?: string });
    expect(lines.map(l => l.kind)).toEqual(["next", "edit", "next", "start", "move", "cancel"]);
    expect(lines.map(l => l.project)).toEqual(lines.map(() => repo));
  }, T);
  it("a card named by its place, one of two with the same words and time: refused, and both get numbers to name it by", () => {
    const twins = () => {
      write(data("next.json"), [{ text: "same", at, category: "fix" }, { text: "same", at, category: "fix", images: ["images/b.png"] }]);
      write(data("board-ids.json"), { last: { T: 9, Q: 1, F: 0 }, queued: {}, done: {} });
    };
    for (const args of [["take", "2"], ["hold", "2", "why"], ["unhold", "2"], ["category", "2", "feature"], ["unqueue", "2", "why"], ["unqueue", "2", "why", "--answer", "not now"]]) {
      twins();
      const r = node(next(...args));
      expect(r.code, `${args}: ${r.out}`).toBe(2);
      expect(r.err).toContain("T10 and T11");
      expect(cards("next.json")).toEqual([{ id: "T10", text: "same", at, category: "fix" }, { id: "T11", text: "same", at, category: "fix", images: ["images/b.png"] }]);
      expect(ids("taken.json")).toEqual(["T8", "T9"]);
      for (const f of ["unqueued.json", "asker-asks.jsonl"]) expect(fs.existsSync(data(f)), f).toBe(false);
    }
    expect(node(next("take", "T11")).code).toBe(0);
    expect(card("taken.json", "T11")).toMatchObject({ images: ["images/b.png"] });
    expect(ids("next.json")).toEqual(["T10"]);
    // the other one queued only as the command goes to take the lock
    write(data("next.json"), [{ text: "same", at, category: "fix" }]);
    const { main } = race("lock", "", next("take", "1"), code(`const { readJson } = await import("${CORE}/queue-lib.mjs"); writeJson(p.next, [{ text: "same", at: "${at}", category: "fix", images: ["images/b.png"] }, ...readJson(p.next, [])]);`));
    expect(main.code, main.out).toBe(2);
    expect(main.err).toContain("the same words");
    expect(cards("next.json")).toHaveLength(2);
  }, T);
  it("Close on an idea: a verdict the designer gives just before its lock stands, and the close is refused", () => {
    write(data("questions.json"), [{ id: "Q1", at, text: "An idea", brainstorm: true }]);
    write(data("question-answers.json"), { Q1: { at, text: "Here is how." } });
    write(data("next.json"), [{ text: "no number yet", at, category: "fix" }]);
    const { main } = race("first lock", "", code(`const { apply } = await import("${CORE}/board/actions.mjs"); process.stdout.write(apply(p.project, { kind: "brainstorm-close", id: "Q1", text: "Done with it" }, { designer: false }));`),
      code(`writeJson(p.data + "/ideas.json", { Q1: { verdict: { how: "proceed", at: "${at}" } } });`));
    expect(main.code, main.err).toBe(0);
    expect(main.out).toMatch(/^Only the designer/);
    expect((read(data("ideas.json")) as Record<string, { verdict?: object }>).Q1.verdict).toMatchObject({ how: "proceed" });
    expect((read(data("questions.json")) as Array<{ closed?: string }>)[0].closed).toBeUndefined();
  }, T);
  it("next unqueue --answer: a card with no number yet gets it first, so its answer names it", () => {
    write(data("next.json"), [{ text: "just queued", at, category: "fix" }]);
    const r = node(next("unqueue", "1", "why", "--answer", "not now"));
    expect(r.code, r.err).toBe(0);
    expect(JSON.parse(fs.readFileSync(data("asker-asks.jsonl"), "utf8").trim())).toMatchObject({ kind: "answer-card", id: "T10" });
    expect(read(data("unqueued.json"))).toMatchObject([{ id: "T10", text: "just queued" }]);
    expect(cards("next.json")).toEqual([]);
  }, T);
  it("next add --idea: an idea the designer parks just before its lock gets no card", () => {
    write(data("questions.json"), [{ id: "Q1", at, text: "An idea", brainstorm: true }]);
    write(data("question-answers.json"), { Q1: { at, text: "Here is how." } });
    const { main, rival } = race("lock", "", next("add", "more of it", "--category", "fix", "--idea", "Q1"), press({ kind: "idea-park", id: "Q1", how: "later", reason: "later" }));
    expect(landed(rival), rival.out + rival.err).toBe(true);
    expect(main.code).toBe(2);
    expect(main.err).toContain("the designer parked Q1");
    expect(ids("next.json")).toEqual(["T1", "T2"]);
  }, T);
  it("next pick: a card the board takes off the queue just before its lock, and back, is asked about again", () => {
    const option = "Start it on Codex [worker: codex]", pick = next("pick", "T1", "--agent", "codex", "--decide", "D-T1worker");
    const bell = `${state}/bell.jsonl`, line = (l: object) => JSON.stringify({ v: 1, at, ...l }) + "\n";
    write(data("decided.md"), `# Decided\n\n## F\n- D-T1worker · 2026-12-23 · T1: which worker? — ${option} [rec: Wait · own]\n`);
    write(bell, line({ kind: "answer", id: "D-T1worker", text: option, designer: true, option, project: repo, card: "T1", cardDigest: cardDigest({ text: "one" }) }));
    const { main } = race("lock", "", pick, ["-e", `require("node:fs").appendFileSync(${JSON.stringify(bell)}, ${JSON.stringify(line({ kind: "cancel", id: "T1", text: "one", whose: "PM", project: repo }))})`]);
    expect(main.code, main.out).toBe(2);
    expect(card("next.json", "T1")).not.toHaveProperty("agent");
    // the same pick with nothing in between stands
    write(bell, fs.readFileSync(bell, "utf8").split("\n")[0] + "\n");
    const ok = node(pick);
    expect(ok.code, ok.err).toBe(0);
    expect(card("next.json", "T1")).toMatchObject({ agent: "codex" });
  }, T);
  it("the automatic holds: a press while they are worked out is kept, and a hold changed meanwhile stands", () => {
    write(data("next.json"), [{ id: "T1", text: "one", at, category: "fix", hold: { reason: "after T5, same x", at, auto: { after: "T5", why: "touches" } } }, { id: "T2", text: "two", at, category: "fix" }]);
    const { main, rival } = race("read", "next.json", code(`const { refreshNext } = await import("${CORE}/tiers.mjs"); refreshNext(writeJson);`), press({ kind: "task", text: "rival" }));
    expect(main.code, main.err).toBe(0);
    expect(landed(rival), rival.err).toBe(true);
    expect(card("next.json", "T1")?.hold).toBeUndefined();
    expect(cards("next.json").map(x => x.text)).toEqual(["one", "two", "rival"]);
  }, T);
});

describe("every write of the three files is read and written under the lock", () => {
  const NEXT = ["next.json"], TAKEN = ["taken.json"], TODO = ["todo.json"];
  const H = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `T${50 + i}`, text: `h${i}`, at, tier: "H", category: "harness" }));
  const idea = (more: Record<string, unknown> = {}) => {
    write(data("questions.json"), [{ id: "Q1", at, text: "An idea", brainstorm: true, tasks: ["T1"], ...more }]);
    write(data("question-answers.json"), { Q1: { at, text: "Here is how." } });
    write(data("next.json"), [{ id: "T1", text: "one", at, category: "fix", question: "Q1" }, { id: "T2", text: "two", at, category: "fix" }]);
  };
  const cases: Array<[string, () => string[], string[], (() => void)?]> = [
    ["next add", () => next("add", "new", "--category", "fix"), NEXT],
    ["next category, queued", () => next("category", "T1", "feature"), NEXT],
    ["next category, taken", () => next("category", "T9", "feature"), TAKEN],
    ["next hold", () => next("hold", "T1", "why"), NEXT],
    ["next hold --after harness", () => next("hold", "T1", "--after", "harness"), NEXT, () => write(data("taken.json"), H(8))],
    ["next unhold", () => next("unhold", "T2"), NEXT],
    ["next close", () => next("close", "T9", "why"), TAKEN],
    ["next unqueue", () => next("unqueue", "T1", "why"), NEXT],
    ["next take", () => next("take", "T1"), ["next.json", "taken.json"]],
    ["next sweep", () => next("sweep"), TAKEN, () => write(data("team-status.json"), { updated: at, people: [], done: ["Fix: nine (T9)"] })],
    ["the automatic holds (tiers.mjs refreshNext)", () => code(`const { refreshNext } = await import("${CORE}/tiers.mjs"); refreshNext(writeJson);`), NEXT,
      () => write(data("next.json"), [{ id: "T1", text: "one", at, category: "fix", hold: { reason: "after T5, same x", at, auto: { after: "T5", why: "touches" } } }])],
    ["team auto's hold (pool.mjs poolHold)", () => code(`const { poolHold } = await import("${CORE}/pool.mjs"); poolHold("feature/t1-x", "", [["eng1", "eng1 is working"]], { size: 1 });`), NEXT],
    ["team auto's hold lifted (pool.mjs poolHold)", () => code(`const { poolHold } = await import("${CORE}/pool.mjs"); poolHold("feature/t2-x", "", null, { size: 1 });`), NEXT,
      () => write(data("next.json"), [{ id: "T2", text: "two", at, category: "fix", hold: { reason: "no free member", at, pool: true } }])],
    ["ringmaster done (done.mjs finishTaken)", () => [`${CORE}/done.mjs`, "--feature", "nine is done (T9)"], TAKEN],
    ["a report's card (feedback.mjs queueCard)", () => code(`const { queueCard } = await import("${CORE}/feedback.mjs"); queueCard(p, { id: "R-1", sorted: { summary: "a report" } }, "proj");`), NEXT],
    ["the numbers (ids.mjs numberAll)", () => code(`const { numberAll } = await import("${CORE}/board/ids.mjs"); numberAll(p);`), ["next.json", "todo.json"],
      () => { write(data("next.json"), [{ text: "one", at }]); write(data("todo.json"), [{ text: "three", at }]); }],
    ["a Make a task reply (questions.mjs settleIdeas)", () => code(`const { settleIdeas } = await import("${CORE}/board/questions.mjs"); const { bell } = await import("${CORE}/board/actions.mjs"); settleIdeas(p, undefined, lines => bell(p, ...lines));`), NEXT, () => {
      write(data("questions.json"), [{ id: "Q1", at, text: "A question" }, { id: "Q2", at, text: "make", makeTask: "Q1" }]);
      write(data("question-answers.json"), { Q1: { at, text: "yes" }, Q2: { at, text: "The made card" } });
    }],
    ["a Make on a parked idea (questions.mjs keptOn)", () => code(`const { settleIdeas } = await import("${CORE}/board/questions.mjs"); settleIdeas(p);`), NEXT, () => {
      write(data("questions.json"), [{ id: "Q1", at, text: "An idea", brainstorm: true }, { id: "Q2", at, text: "make", makeTask: "Q1" }]);
      write(data("question-answers.json"), { Q1: { at, text: "yes" }, Q2: { at, text: "The made card" } });
      write(data("ideas.json"), { Q1: { parked: { at, reason: "later" } } });
    }],
    ["the asker's tasks (questions.mjs settleTasks)", () => code(`const { settleTasks } = await import("${CORE}/board/questions.mjs"); settleTasks(p);`), TODO,
      () => write(data("asker-tasks.jsonl"), JSON.stringify({ at, text: "asked for", card: "T9" }) + "\n")],
    ["board: a to-do", () => press({ kind: "todo", text: "new" }), TODO],
    ["board: New task", () => press({ kind: "task", text: "new" }), NEXT],
    ["board: Drop", () => press({ kind: "drop", id: "T3" }), TODO],
    ["board: Start", () => press({ kind: "start", id: "T3" }), TODO],
    ["board: Queue", () => press({ kind: "queue", id: "T3" }), ["next.json", "todo.json"]],
    ["board: Edit", () => press({ kind: "edit", id: "T3", text: "changed" }), TODO],
    ["board: Park", () => press({ kind: "unqueue", id: "T1" }), ["next.json", "todo.json"]],
    ["board: Start it next", () => press({ kind: "nudge", id: "T2" }), NEXT],
    ["board: a category, queued", () => press({ kind: "category", id: "T1", category: "feature" }), NEXT],
    ["board: a category, taken", () => press({ kind: "category", id: "T9", category: "feature" }), TAKEN],
    ["board: Move in Queued", () => press({ kind: "move", id: "T2", before: "T1" }), NEXT],
    ["board: Move in To do", () => press({ kind: "move", id: "T3", before: "T4" }), TODO],
    ["board: Make an idea", () => press({ kind: "question-idea", id: "Q1", text: "an idea" }), TODO, () => {
      write(data("questions.json"), [{ id: "Q1", at, text: "A question" }]);
      write(data("question-answers.json"), { Q1: { at, text: "yes" } });
    }],
    ["board: Park an idea", () => press({ kind: "idea-park", id: "Q1", how: "later", reason: "later" }), NEXT, idea],
    ["board: an answer's Park option", () => press({ kind: "idea-option", id: "Q1", on: "Q1", option: "Park: not now" }), NEXT, () => {
      idea();
      write(data("question-answers.json"), { Q1: { at, text: "What next?\n\nOptions:\na) Park: not now\nb) Drop: no use" } });
    }],
    ["board: Pick up an idea", () => press({ kind: "idea-pickup", id: "Q1", cards: ["T7"] }), NEXT, () => {
      idea();
      write(data("ideas.json"), { Q1: { parked: { at, reason: "later" }, cards: [{ id: "T7", text: "seven", at }] } });
    }],
    ["board: Pick up a To do idea", () => press({ kind: "idea-pickup", id: "T3" }), TODO],
  ];
  it.each(cases)("%s", (_name, main, files, setup) => {
    setup?.();
    const { r, files: wrote } = watched(main());
    expect(wrote, r.out + r.err).toEqual(files);
    if (main()[0]!.endsWith("press.mjs")) expect(r.out).toBe("");
  }, T);

  it("the designer's queued cards ring under the lock their card is written in", () => {
    write(data("questions.json"), [{ id: "Q1", at, text: "A question" }, { id: "Q2", at, text: "make", makeTask: "Q1" }]);
    write(data("question-answers.json"), { Q1: { at, text: "yes" }, Q2: { at, text: "The made card" } });
    const settle = code(`const { settleIdeas } = await import("${CORE}/board/questions.mjs"); const { bell } = await import("${CORE}/board/actions.mjs"); settleIdeas(p, undefined, lines => bell(p, ...lines));`);
    for (const main of [settle, press({ kind: "task", text: "new" }), press({ kind: "queue", id: "T3" })]) expect(watched(main).rang).toBe(true);
  }, T);
  it("Make it a card on a report: its card and that card's bell line in one hold, the line there even if the answer isn't saved", () => {
    const source = { RINGMASTER_SOURCE: repo, RINGMASTER_STATE_ROOT: `${dir}/state` };
    const sorted = { kind: "bug", area: "holds", symptom: "refused", command: "next", clusterKey: "k", summary: "A report.", ask: "Fix it.", causeGuess: "" };
    write(`${dir}/state/feedback/R-1.json`, { id: "R-1", kind: "bug", at, project: "proj", release: "v0.56.0", text: "t", cards: [], refs: [], status: "new", held: [], sorted });
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    const asked = node(press({ kind: "feedback", id: "R-1", act: "card" }), source);
    expect(asked, asked.err).toMatchObject({ code: 0, out: "" });
    // an answers file that can't be written: the press fails after its card is made
    fs.rmSync(data("decisions-answers.json"), { force: true });
    fs.mkdirSync(data("decisions-answers.json"));
    const r = node(press({ kind: "answer", id: "D-R1card", text: "Make it a card" }), { ...source, NODE_OPTIONS: `--import=${dir}/hook.mjs`, T896_ON: "watch", T896_OUT: `${dir}/writes.jsonl`, T896_DATA: data("").replace(/\/$/, "") });
    expect(r.code === 0 && !r.out, r.err).toBe(false);
    expect(cards("next.json").at(-1)?.text).toContain("A report.");
    const rung = fs.readFileSync(`${dir}/writes.jsonl`, "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(l => l.file === "bell.jsonl");
    expect(rung).toEqual([{ file: "bell.jsonl", write: true, read: true }]);
  }, T);

  it("next take --tier H on a full harness line: its hold", () => {
    write(data("taken.json"), H(8));
    // refused with the hold written, so run apart from the table (which wants a clean exit)
    const { main } = race("write", "next.json", next("take", "T1", "--tier", "H"), press({ kind: "task", text: "rival" }));
    expect(main.code).toBe(1);
    expect(card("next.json", "T1")?.hold).toBeTruthy();
    expect(read(`${dir}/rival.json`).out).toBe(BUSY);
  }, T);

  const batch = () => {
    fs.rmSync(repo + "/.git", { recursive: true, force: true });
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "start");
    const tree = `${repo}-team/eng1`;
    git("worktree", "add", "-q", "-b", "fix/t8-t9", tree, "main");
    for (const [f, m] of [["a.ts", "T8: eight"], ["b.ts", "T9: nine"]] as const) {
      write(`${tree}/${f}`, `${f}\n`);
      spawnSync("git", ["-C", tree, "add", f]);
      spawnSync("git", ["-C", tree, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", m]);
    }
    write(data("team-status.json"), { updated: at, people: [{ who: "eng1", tree, now: "T8" }], done: [] });
    write(data("taken.json"), cards("taken.json").map(x => ({ ...x, tier: "S" })));
    return [`${CORE}/reviewed.mjs`, "fix/t8-t9", git("rev-parse", "--short=10", "fix/t8-t9").trim(), "--drop", "T9"];
  };
  it("reviewed --drop: the dropped card back to Queued", () => {
    const { files, r } = watched(batch());
    expect(files, r.err).toEqual(NEXT);
    expect(ids("next.json")).toEqual(["T1", "T2", "T9"]);
  }, T);
  it("a merge or a done on a queue busy past its wait goes on, and says what marks its cards", () => {
    write(`${dir}/busy/flock`, "#!/bin/sh\nexit 75\n"); // as flock ends when its wait is over
    fs.chmodSync(`${dir}/busy/flock`, 0o755);
    const finish = (by: string) => node(code(`const { finishTaken } = await import("${CORE}/done.mjs"); console.log(JSON.stringify(finishTaken(["T8"], "${by}")));`), { PATH: `${dir}/busy:${process.env.PATH}` });
    const merge = finish("merge"), done = finish("done");
    for (const r of [merge, done]) expect(r).toMatchObject({ code: 0, out: "[]" });
    expect(merge.err).toContain('T8 not marked finished in taken.json. Main\'s merge counts as finished all the same; ringmaster next close <id> "merged" clears');
    expect(done.err).toContain("Run ringmaster next sweep to mark them");
    expect(card("taken.json", "T8")!.finished).toBeUndefined();
  }, T);
  it("reviewed --drop on a queue busy past its wait: the review and its dropped code are recorded, and it says the card isn't back", () => {
    const args = batch();
    write(`${dir}/busy/flock`, "#!/bin/sh\nexit 75\n"); // as flock ends when its wait is over
    fs.chmodSync(`${dir}/busy/flock`, 0o755);
    const r = node(args, { PATH: `${dir}/busy:${process.env.PATH}` });
    expect(r.code).toBe(1);
    expect(r.err).toContain("T9 reverted on fix/t8-t9 and the review recorded");
    expect(r.err).toContain("it isn't back in Queued: queue it again with ringmaster next add");
    expect(ids("next.json")).toEqual(["T1", "T2"]);
    const all = (fs.readdirSync(dir, { recursive: true }) as string[]).filter(f => path.basename(f) === "reviewed.json");
    expect(all).toHaveLength(1);
    expect(read(`${dir}/${all[0]}`)["fix/t8-t9"]).toMatchObject({ head: git("rev-parse", "fix/t8-t9").trim(), dropped: ["T9"] });
  }, T);

  it("a verdict that parks an idea takes its card off Queued, and Change puts it back, each in one hold", () => {
    idea({ studies: ["T9"], tasks: ["T1"] });
    write(`${dir}/previews/rail/index.html`, "<title>The rail</title>");
    write(`${dir}/previews/.studies.json`, { rail: { project: "proj", card: "T9", at } });
    write(data("taken.json"), [{ id: "T9", text: "A study", at, finished: { at, by: "done" } }]);
    write(data("decisions.json"), { decide: [], run: [], look: [{ id: "L-T9", title: "Rail (T9)", what: "Open it", link: "http://localhost:4790/rail/", study: true, feature: "Rail", asked: at }] });
    const park = watched(press({ kind: "idea-verdict", id: "Q1", look: "L-T9", verdict: "park", text: "later" }));
    expect(park.r.out).toBe("");
    expect(park.files).toEqual(NEXT);
    expect(ids("next.json")).toEqual(["T2"]);
    const change = watched(press({ kind: "idea-change", id: "Q1" }));
    expect(change.r.out).toBe("");
    expect(change.files).toEqual(NEXT);
    expect(ids("next.json")).toEqual(["T1", "T2"]);
  }, T);
});

describe("the lock", () => {
  it("held too long: every command and press refuses, and writes nothing", async () => {
    const h = await holder();
    const was = ["next.json", "todo.json", "taken.json", "board-ids.json"].map(f => fs.readFileSync(data(f), "utf8"));
    try {
      // at once: each waits the lock's 3 s out
      const cli = [["hold", "T1", "why"], ["take", "T1"], ["pick", "T1", "--agent", "codex", "--decide", "D-1"]];
      const presses = [{ kind: "task", text: "x" }, { kind: "queue", id: "T3" }, { kind: "unqueue", id: "T1" }];
      const ran = await Promise.all([...cli.map(a => nodeAsync(next(...a))), ...presses.map(a => nodeAsync(press(a)))]);
      cli.forEach((a, i) => expect(ran[i], a.join(" ")).toMatchObject({ code: 1, err: `ringmaster next: ${BUSY}` }));
      presses.forEach((a, i) => expect(ran[cli.length + i], a.kind).toMatchObject({ code: 0, out: BUSY }));
    } finally { await h.kill(); }
    expect(["next.json", "todo.json", "taken.json", "board-ids.json"].map(f => fs.readFileSync(data(f), "utf8"))).toEqual(was);
    // the holder was killed: its lock went with it
    expect(node(next("take", "T1")).code).toBe(0);
  }, T);
  it("the board's look goes on while it's held: new cards keep the numbers they'll get, unwritten, and a Make waits for the next look", async () => {
    write(data("next.json"), [{ text: "no number yet", at }]);
    write(data("questions.json"), [{ id: "Q1", at, text: "A question" }, { id: "Q2", at, text: "make", makeTask: "Q1" }]);
    write(data("question-answers.json"), { Q1: { at, text: "yes" }, Q2: { at, text: "The made card" } });
    const look = code(`const { numberAll } = await import("${CORE}/board/ids.mjs"); const { settleIdeas } = await import("${CORE}/board/questions.mjs"); const made = settleIdeas(p); console.log(JSON.stringify({ made, next: numberAll(p).next.map(x => x.id) }));`);
    const h = await holder();
    try {
      const r = node(look);
      expect(r.code, r.err).toBe(0);
      expect(JSON.parse(r.out)).toEqual({ made: [], next: ["T10"] });
      expect(cards("next.json")).toEqual([{ text: "no number yet", at }]);
    } finally { await h.kill(); }
    const r = node(look);
    expect(JSON.parse(r.out).next).toHaveLength(2);
    expect(ids("next.json")).toHaveLength(2);
  }, T);
  it("a look that waited on it in vain gives the counters as they are after the wait, not before", async () => {
    write(data("next.json"), [{ text: "no number yet", at }]);
    const h = await holder();
    try {
      // the holder numbers a card of its own while the look waits (flock is the wait)
      const waited = { last: { T: 40, Q: 7, F: 0 }, queued: {}, done: {} };
      const r = node(code(`const cp = (await import("node:child_process")).default; const { syncBuiltinESMExports } = await import("node:module"); const run = cp.spawnSync;
        cp.spawnSync = (c, ...a) => { const r = run(c, ...a); if (c === "flock") writeJson(p.ids, ${JSON.stringify(waited)}); return r; }; syncBuiltinESMExports();
        const { numberAll } = await import("${CORE}/board/ids.mjs"); const { ids, next } = numberAll(p); console.log(JSON.stringify({ last: ids.last, next: next.map(x => x.id) }));`));
      expect(r.code, r.err).toBe(0);
      expect(JSON.parse(r.out)).toEqual({ last: { T: 41, Q: 8, F: 0 }, next: ["T41"] });
    } finally { await h.kill(); }
  }, T);
  it("a holder can take it again (a press's own numbering), and lets go when its work throws", async () => {
    const { withQueueLock } = await import("../core/queue-lib.mjs");
    const d = data("");
    expect(withQueueLock(d, () => withQueueLock(d, () => "in", 0), 0)).toBe("in");
    expect(() => withQueueLock(d, () => { throw new Error("no"); }, 0)).toThrow("no");
    expect(withQueueLock(d, () => "again", 0)).toBe("again");
    expect(fs.readdirSync(path.join(d, ".queue-lock"))).toEqual([]);
  });
  it("a link or a file where its folder goes is refused, and nothing is changed", async () => {
    const { withQueueLock } = await import("../core/queue-lib.mjs");
    const lock = data(".queue-lock"), no = () => withQueueLock(data(""), () => { throw new Error("ran"); }, 0);
    fs.mkdirSync(`${dir}/elsewhere`, { recursive: true });
    fs.symlinkSync(`${dir}/elsewhere`, lock);
    expect(no).toThrow("Could not lock the queue");
    fs.rmSync(lock);
    fs.writeFileSync(lock, "");
    expect(no).toThrow("Could not lock the queue");
  });
});
