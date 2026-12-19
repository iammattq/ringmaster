// A member's permission prompt on the board (HF6): core/permission.mjs, run as Claude Code runs the PermissionRequest
// hook (input on stdin, decision on stdout), against a scratch project, with the board's answer written to
// decisions-answers.json while it waits.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { callText, cut, decisionFor, permissionItem, pidAlive } from "../core/permission.mjs";

const ROOT = path.resolve(__dirname, "..");
const HOOK = ROOT + "/core/permission.mjs";
let dir: string, repo: string, tree: string;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const runs = () => read(data("decisions.json")).run as { id: string; title: string; options?: string[]; member?: string; commands: string[] }[];

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_PERMISSION_POLL_MS: "50", ...extra };
}
const input = (extra: Record<string, unknown> = {}) => ({ hook_event_name: "PermissionRequest", cwd: tree, tool_name: "Bash", tool_input: { command: "git push origin feature/x", description: "Push the branch" }, ...extra });

/** Starts the hook; resolves with its stdout and exit code. */
function hook(inp: object, extra: Record<string, string> = {}, args: string[] = []) {
  const child = spawn("node", [HOOK, ...args], { env: env(extra), stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", d => out += d);
  child.stdin.end(JSON.stringify(inp));
  const done = new Promise<{ out: string; code: number | null }>(r => child.on("exit", code => r({ out, code })));
  return { child, done };
}
/** Waits until `f` is true (a poll every 20 ms, up to 5 s). */
async function until(f: () => boolean) {
  for (let i = 0; i < 250 && !f(); i++) await new Promise(r => setTimeout(r, 20));
  expect(f()).toBe(true);
}
const decision = (out: string) => JSON.parse(out).hookSpecificOutput;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "permission-test-"));
  repo = dir + "/proj";
  tree = dir + "/proj-team/eng7";
  fs.mkdirSync(tree, { recursive: true });
  put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: ".ringmaster" });
  put(data("decisions.json"), { decide: [], look: [], run: [{ id: "R1", what: "w", commands: ["x"] }] });
  put(data("decisions-answers.json"), { D9: "yes" });
  put(data("team-status.json"), { people: [{ who: "eng7 (pool)", tree, now: "T9" }] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the permission item", () => {
  it("is titled '<member> asks: <command, 60 chars>', with Allow / Deny and the whole command", () => {
    const long = "pnpm exec vitest run --maxWorkers=2 test/permission.test.ts test/harness.test.ts test/board.test.ts";
    const item = permissionItem("eng7", "Bash", { command: long }, "P-eng7-1");
    expect(item.title).toBe(`eng7 asks: ${long.slice(0, 59).trimEnd()}…`);
    expect(item.title.length).toBeLessThanOrEqual("eng7 asks: ".length + 60);
    expect(item).toMatchObject({ commands: [long], options: ["Allow", "Deny"], member: "eng7", auto: "permission" });
    expect(callText("Edit", { file_path: "/a/b.ts", old_string: "x" })).toBe("Edit /a/b.ts");
    expect(callText("WebFetch", { url: "https://x.dev", prompt: "p" })).toBe("WebFetch https://x.dev");
    expect(cut("a\n  b")).toBe("a b");
    // a dialog: its first question (T171)
    expect(callText("AskUserQuestion", { questions: [{ question: "Deploy which build?", options: [] }] })).toBe('a question: "Deploy which build?"');
  });
  it("Allow (with or without notes) allows this call only; Deny's notes, or any other words, deny with them", () => {
    expect(decisionFor("Allow")).toEqual({ behavior: "allow" });
    expect(decisionFor("Allow: once")).toEqual({ behavior: "allow" });
    expect(decisionFor("Deny")).toEqual({ behavior: "deny", message: "The designer denied this on the board." });
    expect(decisionFor("Deny: use git -C")).toEqual({ behavior: "deny", message: "The designer denied this on the board: use git -C" });
    expect(decisionFor("Allow it if the tests pass")).toEqual({ behavior: "deny", message: "The designer denied this on the board: Allow it if the tests pass" });
  });
});

describe("the hook", () => {
  it("puts the item on the board, returns allow from the board's answer, and takes the item and answer down", async () => {
    const h = hook(input());
    await until(() => runs().length === 2);
    const item = runs()[1];
    expect(item).toMatchObject({ id: `P-eng7-${h.child.pid}`, title: "eng7 asks: git push origin feature/x", options: ["Allow", "Deny"], member: "eng7" });
    put(data("decisions-answers.json"), { D9: "yes", [item.id]: "Allow" });
    const r = await h.done;
    expect(decision(r.out)).toEqual({ hookEventName: "PermissionRequest", decision: { behavior: "allow" } });
    expect(runs().map(x => x.id)).toEqual(["R1"]);
    expect(read(data("decisions-answers.json"))).toEqual({ D9: "yes" });
  });

  it("returns deny with the designer's note as the reason", async () => {
    const h = hook(input());
    await until(() => runs().length === 2);
    put(data("decisions-answers.json"), { [runs()[1].id]: "Deny: push from the PM" });
    expect(decision((await h.done).out).decision).toEqual({ behavior: "deny", message: "The designer denied this on the board: push from the PM" });
    expect(runs().map(x => x.id)).toEqual(["R1"]);
  });

  it("gives no decision on timeout, so the window asks, and takes the item down", async () => {
    const r = await hook(input(), { RINGMASTER_PERMISSION_TIMEOUT_S: "0.4" }).done;
    expect(r).toEqual({ out: "", code: 0 });
    expect(runs().map(x => x.id)).toEqual(["R1"]);
  });

  it("gives no decision once the call is answered in the window; an earlier identical call doesn't count", async () => {
    const t = dir + "/t.jsonl";
    const use = (id: string) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Bash", input: { description: "Push the branch", command: "git push origin feature/x" } }] } });
    const result = (id: string) => JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });
    put(t, [use("old"), result("old"), use("ours")].join("\n") + "\n");
    const h = hook(input({ transcript_path: t }));
    await until(() => runs().length === 2);
    await new Promise(r => setTimeout(r, 200));
    expect(runs().length).toBe(2); // the earlier call's result doesn't end the wait
    fs.appendFileSync(t, result("ours") + "\n");
    expect(await h.done).toEqual({ out: "", code: 0 });
    expect(runs().map(x => x.id)).toEqual(["R1"]);
  });

  it("takes the item down when Claude Code stops it", async () => {
    const h = hook(input());
    await until(() => runs().length === 2);
    h.child.kill("SIGTERM");
    expect((await h.done).out).toBe("");
    expect(runs().map(x => x.id)).toEqual(["R1"]);
  });

  it("names a session outside the board by its folder; with no project it does nothing", async () => {
    const other = dir + "/elsewhere";
    fs.mkdirSync(other);
    const h = hook(input({ cwd: other }), { RINGMASTER_PERMISSION_TIMEOUT_S: "5" });
    await until(() => runs().length === 2);
    expect(runs()[1].title).toBe("elsewhere asks: git push origin feature/x");
    h.child.kill("SIGTERM");
    await h.done;
    const none = spawnSync("node", [HOOK], { input: JSON.stringify(input()), env: env({ RINGMASTER_PROJECT: dir + "/nothing" }), cwd: dir, encoding: "utf8" });
    expect(none.stdout).toBe("");
    expect(none.status).toBe(0);
  });
});

describe("the PM's prompt (T457: pm-settings.json runs the hook with --pm)", () => {
  const pmHook = (extra: Record<string, string> = {}, inp: object = input({ cwd: repo })) => hook(inp, extra, ["--pm"]);
  const lapsed = () => dir + "/state/pm-permission-lapsed.json";

  it("puts 'PM asks: <command>' on the board, named by the project's pmName, and returns the board's Allow", async () => {
    const h = pmHook();
    await until(() => runs().length === 2);
    const item = runs()[1];
    expect(item).toMatchObject({ id: `P-pm-proj-${h.child.pid}`, title: "PM asks: git push origin feature/x", options: ["Allow", "Deny"], member: "pm-proj" });
    expect((item as { what?: string }).what).toContain("pm-proj (the PM) wants to use Bash (Push the branch)");
    put(data("decisions-answers.json"), { [item.id]: "Allow" });
    expect(decision((await h.done).out)).toEqual({ hookEventName: "PermissionRequest", decision: { behavior: "allow" } });
    expect(runs().map(x => x.id)).toEqual(["R1"]);
    expect(fs.existsSync(lapsed())).toBe(false);
  });

  it("uses the config's pmName; Deny's notes, or words alone, reach the PM as the reason", async () => {
    put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: ".ringmaster", pmName: "boss" });
    const h = pmHook();
    await until(() => runs().length === 2);
    expect(runs()[1]).toMatchObject({ id: `P-boss-${h.child.pid}`, member: "boss", title: "PM asks: git push origin feature/x" });
    put(data("decisions-answers.json"), { [runs()[1].id]: "Deny: merge with ringmaster merge" });
    expect(decision((await h.done).out).decision).toEqual({ behavior: "deny", message: "The designer denied this on the board: merge with ringmaster merge" });
    const w = pmHook();
    await until(() => runs().length === 2);
    put(data("decisions-answers.json"), { [runs()[1].id]: "not now" });
    expect(decision((await w.done).out).decision).toEqual({ behavior: "deny", message: "The designer denied this on the board: not now" });
  });

  it("its dialog (AskUserQuestion) goes up the same way", async () => {
    const h = pmHook({}, input({ cwd: repo, tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Ship v1.2?", options: [] }] } }));
    await until(() => runs().length === 2);
    expect(runs()[1].title).toBe('PM asks: a question: "Ship v1.2?"');
    h.child.kill("SIGTERM");
    await h.done;
  });

  it("comes down with no decision when answered in the PM's window, and notes no lapse", async () => {
    const t = dir + "/pm.jsonl";
    const use = JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "ours", name: "Bash", input: { description: "Push the branch", command: "git push origin feature/x" } }] } });
    put(t, use + "\n");
    const h = pmHook({}, input({ cwd: repo, transcript_path: t }));
    await until(() => runs().length === 2);
    fs.appendFileSync(t, JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "ours", content: "ok" }] } }) + "\n");
    expect(await h.done).toEqual({ out: "", code: 0 });
    expect(runs().map(x => x.id)).toEqual(["R1"]);
    expect(fs.existsSync(lapsed())).toBe(false);
  });

  it("a window answer that lands while the hook is paused just after the item goes up still brings it down (T491)", async () => {
    // a busy machine can pause the hook between putting the item up and reading the transcript; a result written
    // then is this call's answer, not an earlier call's (the hook reads the transcript before the item goes up)
    const t = dir + "/pm.jsonl";
    put(t, JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "ours", name: "Bash", input: { description: "Push the branch", command: "git push origin feature/x" } }] } }) + "\n");
    const h = pmHook({ RINGMASTER_PERMISSION_UP_PAUSE_MS: "300", RINGMASTER_PERMISSION_TIMEOUT_S: "5" }, input({ cwd: repo, transcript_path: t }));
    await until(() => runs().length === 2);
    fs.appendFileSync(t, JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "ours", content: "ok" }] } }) + "\n");
    expect(await h.done).toEqual({ out: "", code: 0 });
    expect(fs.existsSync(lapsed())).toBe(false); // came down on the window's answer, not by waiting out the 5 s
  });

  it("when the wait passes, comes down and notes the lapse for the watchdog; a member's lapse notes nothing", async () => {
    expect(await hook(input(), { RINGMASTER_PERMISSION_TIMEOUT_S: "0.3" }).done).toEqual({ out: "", code: 0 });
    expect(fs.existsSync(lapsed())).toBe(false);
    const before = Date.now();
    expect(await pmHook({ RINGMASTER_PERMISSION_TIMEOUT_S: "0.3" }).done).toEqual({ out: "", code: 0 });
    expect(runs().map(x => x.id)).toEqual(["R1"]);
    const note = read(lapsed());
    expect(note.command).toBe("git push origin feature/x");
    expect(note.at).toBeGreaterThanOrEqual(before);
  });
});

describe("pruneDead (T269: signal 0, not /proc)", () => {
  it("tells a running pid from a gone one: ours, another user's (EPERM) and an ended one", () => {
    const gone = spawnSync("sh", ["-c", "echo $$"], { encoding: "utf8" });
    expect(pidAlive(process.pid)).toBe(true);
    expect(pidAlive(1)).toBe(true);
    expect(pidAlive(Number(gone.stdout))).toBe(false);
  });
  it("takes down only the items whose hook's pid is gone", () => {
    const gone = Number(spawnSync("sh", ["-c", "echo $$"], { encoding: "utf8" }).stdout);
    const item = (pid: number) => ({ id: `P-eng7-${pid}`, auto: "permission", member: "eng7", commands: ["x"] });
    put(data("decisions.json"), { decide: [], look: [], run: [{ id: "R1", what: "w", commands: ["x"] }, item(process.pid), item(gone)] });
    const r = spawnSync("node", ["--input-type=module", "-e", `import { pruneDead } from ${JSON.stringify(HOOK)}; console.log(JSON.stringify(pruneDead()));`], { env: env(), encoding: "utf8" });
    expect(JSON.parse(r.stdout)).toEqual([`P-eng7-${gone}`]);
    expect(runs().map(x => x.id)).toEqual(["R1", `P-eng7-${process.pid}`]);
  });
});

it("keeps polling through lock contention and consumes the latest answer once the writer releases", async () => {
  // The wrapper signals a real timeout so we can release without racing a sleep.
  const bin = dir + "/bin", timedOut = dir + "/timed-out";
  put(bin + "/flock", `#!/bin/sh
PATH="${process.env.PATH}"
flock "$@"
rc=$?
if [ "$rc" = 1 ]; then touch "${timedOut}"; fi
exit "$rc"
`);
  fs.chmodSync(bin + "/flock", 0o755);
  const h = hook(input(), { PATH: bin + ":" + process.env.PATH, RINGMASTER_PERMISSION_TIMEOUT_S: "10" });
  await until(() => runs().length === 2);
  const id = runs()[1].id;
  const fd = fs.openSync(data("."), "r");
  try {
    expect(spawnSync("flock", ["-n", "3"], { stdio: ["ignore", "ignore", "ignore", fd] }).status).toBe(0);
    put(data("decisions-answers.json"), { D9: "yes", [id]: "Allow" });
    await until(() => fs.existsSync(timedOut));
    expect(h.child.exitCode).toBeNull();
    expect(read(data("decisions-answers.json"))[id]).toBe("Allow");
    put(data("decisions-answers.json"), { D9: "yes", [id]: "Deny" });
  } finally { fs.closeSync(fd); }
  const r = await h.done;
  expect(decision(r.out).decision.behavior).toBe("deny");
  expect(runs().map(x => x.id)).toEqual(["R1"]);
  expect(read(data("decisions-answers.json"))).toEqual({ D9: "yes" });
}, 15000);
