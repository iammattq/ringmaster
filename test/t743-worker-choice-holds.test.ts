import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, expect, it } from "vitest";
import { formatBellLine } from "../core/pm-interactive.mjs";
import { CORE, data, dir, env, lines, read, repo, state, write } from "./helpers/agy-member";

const settings = (workerHarness: string) => write(data("settings.json"), { workerHarness });
const next = (...args: string[]) => spawnSync("node", [CORE + "/next.mjs", ...args], { env: env(), encoding: "utf8" });
function board(action: object, designer = false) {
  const result = spawnSync("node", ["--input-type=module", "-e", `
    import { apply } from "${CORE}/board/actions.mjs";
    const error = apply(process.env.RINGMASTER_PROJECT, JSON.parse(process.argv[1]), { designer: ${designer} });
    if (error) throw Error(error);
  `, JSON.stringify(action)], { env: env(), encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
}

beforeEach(() => {
  write(dir + "/machine.json", { projects: [repo], terminal: "/bin/false" });
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", pool: 1 });
  write(data("team-status.json"), { people: [], done: [] });
  write(data("next.json"), []);
  write(data("taken.json"), []);
  settings("codex");
  const stat = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8");
  write(state + "/slots/eng1.state.json", { loop: process.pid, start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19], state: "free", since: 1 });
  write(state + "/sessions.json", { members: [{ name: "eng1", unit: "u", tree: dir + "/proj-team/eng1", slot: true, started: 1 }] });
});

function launch(extra: Record<string, string> = {}) {
  const id = read(data("taken.json"))[0]?.id ?? "T743";
  const task = `tasks/${id}-y.md`;
  write(data(task), `# ${id}: y\n\nTarget: y\nDone = y\nStop if: y\nSettled: y\n`);
  return spawnSync("bash", [CORE + "/team.sh", "auto", `feature/${id.toLowerCase()}-y`, task], { env: env(extra), encoding: "utf8" });
}
const refusal = (name: string) => `The board default is Codex. Claude was requested for ${name}. Ask the designer "Can you add ${name} from New task on the board with Claude selected?"`;

it.each([["AGENT", ""], ["--agent", "claude"], ["--model", "opus"], ["--effort", "max"]])("holds the default at launch for %s", (flag, value) => {
  // Queue before the change, so launch still has to check even with the add guard.
  settings("claude");
  const add = next("add", "Test task", "--category", "feature", ...(value ? [flag, value] : []));
  expect(add.status, add.stderr).toBe(0);
  const id = read(data("next.json"))[0].id;
  write(data(`tasks/${id}-y.md`), `# ${id}: y\n`);
  const take = next("take", id);
  expect(take.status, take.stderr).toBe(0);
  expect(read(data("taken.json"))[0].agentBy).toBeUndefined();
  settings("codex");
  const r = launch(value ? {} : { AGENT: "claude" });
  expect(r.stderr, JSON.stringify(lines(data("metrics/events.jsonl")))).toContain(refusal(id));
  expect(r.status).not.toBe(0);
  expect(fs.existsSync(state + "/slots/eng1.json")).toBe(false);
});

it.each([["--agent", "claude"], ["--model", "opus"], ["--effort", "max"]])("refuses %s before queueing", (flag, value) => {
  const r = next("add", "Test task", flag, value);
  expect(r.stderr.trim()).toBe(refusal("Test task"));
  expect(r.status).not.toBe(0);
  expect(read(data("next.json"))).toEqual([]);
});

it("rings once per changed setting", () => {
  settings("pm");
  for (const harness of ["codex", "codex"]) board({ kind: "worker-harness", harness }, true);
  expect(lines(data("bell.jsonl")).map(b => formatBellLine(b))).toEqual([
    "The designer set new workers to Codex: start new cards with no agent override; workers already running keep theirs.",
  ]);
});

it("keeps shared effort on the default worker", () => {
  settings("agy");
  const add = next("add", "Test task", "--category", "feature", "--effort", "high");
  expect(add.status, add.stderr).toBe(0);
  const id = read(data("next.json"))[0].id;
  write(data(`tasks/${id}-y.md`), `# ${id}: y\n`);
  const take = next("take", id);
  expect(take.status, take.stderr).toBe(0);
  const r = launch();
  expect(r.status, r.stderr).toBe(0);
  expect(read(state + "/slots/eng1.json").cmd).toEqual(expect.arrayContaining([CORE + "/agy-member.mjs", "--model", "gemini-4-hydrogen-high"]));
});

it("cannot claim designer provenance in an action payload", () => {
  board({ kind: "task", text: "Test task", agent: "claude", agentBy: "designer" });
  expect(read(data("next.json"))[0].agentBy).toBeUndefined();
});

it("requires the designer pick on every card of a batch", () => {
  const cards = ["T1", "T2"].map(id => ({ id, tier: "S", agent: "claude", model: "opus", effort: "high" }));
  const pick = () => spawnSync("node", [CORE + "/tiers.mjs", "pick", "fix/t1-t2", "T1: a", "T2: b"], { env: env(), encoding: "utf8" }).stdout.split("\n");
  write(data("taken.json"), [{ ...cards[0], agentBy: "designer" }, cards[1]]);
  expect(pick()[4]).toBe("");
  write(data("taken.json"), cards.map(c => ({ ...c, agentBy: "designer" })));
  expect(pick()[4]).toBe("designer");
});
