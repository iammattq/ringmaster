// T1039 (L-T1035-b): two cards that share only test files or written guides don't wait for each other. One rule
// (core/tiers.mjs sharedFreely), and every place that turns a shared file into a hold or a refusal gives the same answer:
// the automatic hold, the take, the start's refusal and the check-in's limit.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { firstOverlap, sharedFreely } from "../core/tiers.mjs";
import { CORE, PM, data, env, git, read, repo, write } from "./helpers/harness";

type Item = { id: string; hold?: { reason: string; auto?: { cards?: string[] } } };
const card = (id: string, tier: string) => ({ id, text: `card ${id}`, at: new Date(Date.now() - 6_000_000).toISOString(), category: "fix", tier });
const brief = (id: string, touches: string) => write(data(`tasks/${id}-x.md`), `# ${id}: x\n\nTarget: x\n\n${touches ? `Touches: ${touches}\n\n` : ""}Done = y\n\nStop if: z\n\nSettled: none\n`);
const node = (...a: string[]) => { const r = spawnSync("node", a, { env: env(PM), cwd: repo, encoding: "utf8" }); return { code: r.status, out: r.stdout, err: r.stderr }; };

/** T3 runs on its own branch, which changes `files`, its brief naming `touches`. */
const running = (tier: string, files: string[], touches = files.join(", ")) => {
  git("checkout", "-q", "-b", "feature/t3-x", "main");
  for (const f of files) write(`${repo}/${f}`, "T3\n");
  git("add", "--", ...files); git("commit", "-q", "-m", "T3 step 1"); git("checkout", "-q", "main");
  brief("T3", touches);
  write(data("taken.json"), [card("T3", tier)]);
  fs.appendFileSync(data("metrics/events.jsonl"), JSON.stringify({ kind: "launched", at: new Date().toISOString(), branch: "feature/t3-x", codes: ["T3"] }) + "\n");
};
/** What each place says of T5, queued beside it with `touches`: the reason it's held for, the check-in's limit, whether its
 *  take is refused, and why its start is. */
const answers = (tier: string, touches: string) => {
  brief("T5", touches);
  write(data("next.json"), [card("T5", tier)]);
  expect(node(`${CORE}/next.mjs`).code).toBe(0);
  const hold = (read(data("next.json")) as Item[])[0].hold?.reason ?? "";
  const limit = node("--input-type=module", "-e", `const { limitOf } = await import("${CORE}/checkin.mjs"); const { holdFacts } = await import("${CORE}/tiers.mjs"); process.stdout.write(limitOf(holdFacts())(${JSON.stringify(card("T5", tier))}))`);
  expect(limit.code, limit.err).toBe(0);
  const take = node(`${CORE}/next.mjs`, "take", "T5");
  // the start on its own: T5 taken, whatever the take said
  write(data("next.json"), []); write(data("taken.json"), [card("T3", tier), card("T5", tier)]);
  const start = node(`${CORE}/tiers.mjs`, "untaken", "feature/t5-x", "tasks/T5-x.md");
  expect(start.code).toBe(start.err ? 1 : 0);
  return { hold, limit: limit.out, take: take.code, start: start.err };
};

beforeEach(() => {
  write(`${repo}/.gitignore`, ".ringmaster/\n");
  git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-q", "-m", "start");
  write(data("next.json"), []); write(data("taken.json"), []); write(data("metrics/events.jsonl"), "");
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }, { who: "eng1", now: "" }], done: [] });
});

describe("the rule", () => {
  it("a test file is what the study counted as one; a guide is a .md file", () => {
    for (const f of ["test/a.test.ts", "test/helpers/harness.ts", "./test/a.ts", "test/", "test/**", "board/e2e/t914.mjs", "board/e2e", "doorbell/tests/sync.ts", "src/rail.test.tsx", "**/*.test.ts", "playbook/PM.md", "README.md", "docs/*.md"]) expect(sharedFreely(f), f).toBe(true);
    for (const f of ["vitest.config.mjs", "package.json", "core/tiers.mjs", "core/latest.mjs", "src/test/a.ts", "testing/a.ts", "test*", "board/e2e.config.mjs", "board/", "playbook/", "docs/**", "src/a.mdx", "core/md", "package.json", "test/package.json", "test/fixtures/app/package.json", "test/vitest.config.ts", "board/e2e/vite.config.mjs", "tsconfig.test.json", "test/tsconfig.json"]) expect(sharedFreely(f), f).toBe(false);
  });

  it("leaves those out of an overlap, whichever side names them, and goes on to the next file", () => {
    expect(firstOverlap(["playbook/"], ["playbook/PM.md"])).toBeNull();
    expect(firstOverlap(["playbook/PM.md"], ["playbook/"])).toBeNull();
    expect(firstOverlap(["playbook/"], ["playbook/PM.md", "playbook/hooks.json"])).toBe("playbook/hooks.json");
    expect(firstOverlap(["test/a.test.ts", "core/a.mjs"], ["test/a.test.ts", "core/a.mjs"])).toBe("core/a.mjs");
  });
});

// [what they share, the files T3 changes, T5's Touches, the file T5 waits for]
const CASES: [string, string[], string, string][] = [
  ["only a test", ["test/a.test.ts", "src/a.ts"], "test/a.test.ts, src/b.ts", ""],
  ["only a guide", ["playbook/PM.md", "src/a.ts"], "playbook/PM.md, src/b.ts", ""],
  ["a test, a guide and a code file", ["test/a.test.ts", "docs/day.md", "src/a.ts"], "test/a.test.ts, docs/day.md, src/a.ts", "src/a.ts"],
  ["vitest.config.mjs", ["vitest.config.mjs"], "vitest.config.mjs", "vitest.config.mjs"],
  ["package.json", ["package.json"], "package.json", "package.json"],
  ["code in a folder T5 names", ["src/a.test.ts", "src/a.ts"], "src/", "src/a.ts"],
  ["only a test and a guide in a folder T5 names", ["core/a.test.mjs", "core/README.md"], "core/", ""],
];
describe.each([["off the harness line", "V"], ["on the harness line", "H"]])("two cards %s", (_, tier) => {
  it.each(CASES)("sharing %s", (_what, files, touches, waits) => {
    running(tier, files);
    const a = answers(tier, touches);
    if (!waits) return expect(a).toEqual({ hold: "", limit: "", take: 0, start: "" });
    expect(a.hold).toBe(`after T3, same ${waits}`);
    expect(a.limit).toContain(`same ${waits}`);
    expect(a.start).toContain(`T5's Touches overlap running work: T3 (feature/t3-x) on ${waits}. Nothing started`);
    if (tier === "H") expect(a.take).toBe(1);
  });
});

// the check-in calls it no limit, since the line is the PM's to write, and the start has no files to compare: both as before
describe("a card on the harness line with no Touches line", () => {
  it("is still held", () => {
    running("H", ["test/a.test.ts"]);
    const a = answers("H", "");
    expect(a).toEqual({ hold: "after T3, no Touches line to show it's separate", take: 1, limit: "", start: "" });
  });
  it("still holds, also against one that names only a test", () => {
    running("H", ["test/a.test.ts"], "");
    const a = answers("H", "test/a.test.ts");
    expect(a).toEqual({ hold: "after T3, T3 has no Touches line to show it's separate", take: 1, limit: "", start: "" });
  });
  it("isn't what a card naming only tests is: one beside it starts", () => {
    running("H", ["test/a.test.ts"]);
    expect(answers("H", "core/b.mjs, test/a.test.ts")).toEqual({ hold: "", limit: "", take: 0, start: "" });
  });
});

describe.each([["off the harness line", "V", "src/"], ["on the harness line", "H", "playbook/"]])("two cards naming one folder, %s", (_, tier, folder) => {
  // the start refuses folder against folder, so the take and the check-in hold it too once the running card is at work there
  it.each([["a guide", "day.md"], ["a test", "a.test.mjs"]])("wait for the folder when the running one changed only %s in it", (_what, file) => {
    running(tier, [folder + file], folder);
    const a = answers(tier, folder);
    expect(a.hold).toBe(`after T3, same ${folder}`);
    expect(a.limit).toContain(`same ${folder}`);
    if (tier === "H") expect(a.take).toBe(1);
    expect(a.start).toContain(`T5's Touches overlap running work: T3 (feature/t3-x) on ${folder}. Nothing started`);
  });
  it("still wait for the code file by name when it changed one", () => {
    running(tier, [`${folder}day.md`, `${folder}hooks.json`], folder);
    const a = answers(tier, folder);
    expect(a.limit).toContain(`same ${folder}hooks.json`);
    if (tier === "H") expect(a.hold).toBe("after T3, same playbook/hooks.json");
  });
});

it("a hold from before this rule, on a shared test, is lifted at the next run", () => {
  running("V", ["test/a.test.ts"]);
  brief("T5", "test/a.test.ts");
  write(data("next.json"), [{ ...card("T5", "V"), hold: { reason: "after T3, same test/a.test.ts", at: "2026-12-25T00:00:00Z", auto: { after: "T3", why: "touches", cards: ["T3"] } } }]);
  expect(node(`${CORE}/next.mjs`).code).toBe(0);
  expect((read(data("next.json")) as Item[])[0].hold).toBeUndefined();
});
