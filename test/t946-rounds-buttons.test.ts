// T946 (D-rev070): a safety rounds question asked by hand offered reworded buttons ("Drop fault 5, fix the other two, one more
// round", D-T943rounds3), so its answer gave no round and it had to be asked again. `ringmaster ask` refuses it, naming the button.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string;
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp" };
}
const file = (rel: string) => path.join(repo, ".ringmaster", rel);
const queue = () => JSON.parse(fs.readFileSync(file("decisions.json"), "utf8")).decide;
const ask = (id: string, options?: unknown) => spawnSync("node", [`${CORE}/ask.mjs`, JSON.stringify({
  id, title: "T9: one more safety round for its last fix?", q: "The last fix hasn't been read. It would fix 3 points.", options, newBecause: "new", noBranch: "nothing merges on it",
})], { env: env(), encoding: "utf8", cwd: repo });
function refused(options: unknown, id = "D-T9rounds3") {
  const r = ask(id, options);
  expect(r.status, r.stdout).toBe(1);
  expect(r.stderr).toContain(`${id} not added: a safety rounds question offers only`);
  expect(queue()).toEqual([]);
  return r.stderr;
}
function added(id: string, options: unknown) {
  const r = ask(id, options);
  expect(r.status, r.stderr).toBe(0);
  expect(queue()).toMatchObject([{ id, options }]);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t946-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo + "/.ringmaster", { recursive: true });
  execFileSync("git", ["-C", repo, "init", "-q", "-b", "main"]);
  fs.writeFileSync(file("config.json"), JSON.stringify({ name: "proj", dataDir: ".ringmaster" }));
  fs.writeFileSync(file("decisions.json"), JSON.stringify({ decide: [] }));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a numbered safety rounds question", () => {
  it.each([
    [["Merge with the gaps", "One more round", "Stop"]],
    [["One more round", "Merge with the gaps", "Stop"]],
    [["One more round", "Stop"]],
  ])("goes up with the exact buttons, in any order, or some of them: %j", options => added("D-T9rounds3", options));

  it("is refused with a button reworded, naming the one it wants and where the scope goes", () => {
    const said = refused(["One more round, fixing 3", "Stop"]);
    expect(said).toContain('"One more round, fixing 3" should be "One more round".');
    expect(said).not.toContain('"Stop" should');
    expect(said).toContain("Say what the round covers or leaves out in the question's text (q)");
  });

  it("names the button for each wrong option (D-T943rounds3's)", () => {
    const said = refused(["Drop fault 5, fix the other two, one more round", "One more round with all six faults", "Merge with the gaps, no new safety check", "Stop"]);
    expect(said).toContain('"Drop fault 5, fix the other two, one more round" should be "One more round"; "One more round with all six faults" should be "One more round"; "Merge with the gaps, no new safety check" should be "Merge with the gaps".');
  });

  it.each(["one more round", "One more round ", "Stop."])("is refused with a button that is nearly right: %j", o => {
    expect(refused([o])).toContain(`${JSON.stringify(o)} should be "${/stop/i.test(o) ? "Stop" : "One more round"}"`);
  });

  it("names all three for an option that is none of them", () => {
    expect(refused(["Wait for T921", "Stop"])).toContain('"Wait for T921" should be "Merge with the gaps" or "One more round" or "Stop"');
  });

  it.each([[undefined], [[]]])("is refused with no options, where the board would offer Yes and No: %j", options => {
    expect(refused(options)).toContain("It has no options");
  });

  it("is refused with a bare string, though it is a button's words: the board draws none from it", () => {
    const r = ask("D-T9rounds3", "Stop");
    expect(r.status, r.stdout).toBe(1);
    expect(r.stderr).toContain('D-T9rounds3 not added: its options are a list, drawn from "Merge with the gaps" or "One more round" or "Stop", not "Stop"');
    expect(queue()).toEqual([]);
  });

  it("is refused under an id asked again with a letter", () => {
    refused(["One more round, once T921 lands"], "D-T9rounds4b");
  });
});

it.each(["D-T9rounds", "D-T9fix", "D-rounds2"])("%s, no numbered rounds question, keeps its own options", id => added(id, ["One more round, fixing 3", "Keep every round"]));
