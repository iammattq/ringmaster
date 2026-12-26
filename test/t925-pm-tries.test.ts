// T925: fewer lost PM tries. The merge question's send-back count is held to the log, one refusal names every point outside
// the change and the option's words, and `ringmaster answer` goes alone, as ask does.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { backsRefusal } from "../core/back-count.mjs";
import { fixInPlace } from "../core/tool-guard.mjs";
import { CORE, PM, ROOT, data, dir, env, git, read, repo, write } from "./helpers/harness";

const node = (script: string, ...a: string[]) => { const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...a], { env: env({ ...PM, CLAUDE_BIN: dir + "/claude" }), encoding: "utf8", cwd: repo }); return { code: r.status, out: r.stdout, err: r.stderr }; };
const LISTED = "Merge with the points outside this change listed";
const question = (extra: object = {}) => ({ id: "D-T1m", title: "Merge: permissions read once (T1)", q: "It passed review.", options: ["Merge", "Hold"], rec: "Merge", branch: "t1-card", kind: "feature", newBecause: "new", ...extra });
const ask = (extra: object = {}, ...flags: string[]) => node("ask", JSON.stringify(question(extra)), ...flags);
const lines = (n: number, changed: number[] = []) => Array.from({ length: n }, (_, i) => `line ${i + 1}${changed.includes(i + 1) ? " changed" : ""}`).join("\n") + "\n";
const board = () => read(data("decisions.json"));

/** A card's branch: `file` changed on it. */
function branch(file: string) {
  write(data("taken.json"), [{ id: "T1", tier: "H", agent: "codex" }]);
  write(repo + "/.gitignore", ".ringmaster/\n");
  for (const f of ["core/permission.mjs", "core/next.mjs", "core/tool-guard.mjs", "src/a.ts"]) write(`${repo}/${f}`, lines(40));
  git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "init");
  git("checkout", "-qb", "t1-card");
  write(`${repo}/${file}`, lines(40, [10, 11, 12])); git("commit", "-qam", "T1 work");
}

describe("1: the send-backs a merge question states are the log's", () => {
  /** One send-back per reason, a minute apart. */
  const logged = (...whys: string[]) => write(data("metrics/events.jsonl"), whys.map((why, i) => JSON.stringify({ at: `2026-12-24T01:0${i}:00.000Z`, kind: "back", code: "T1", member: "eng1", branch: "t1-card", why })).join("\n") + "\n");
  beforeEach(() => branch("src/a.ts"));

  it("refuses one send-back with two logged (D-T915m), naming the number and what they were for", () => {
    logged("review", "checks");
    const r = ask({ q: "It passed review after one send-back." });
    expect(r.code).toBe(1);
    expect(r.err).toContain('D-T1m not added: it says "one send-back", but the log has 2 send-backs for this branch (1 review, 1 checks). Say 2');
    expect(board().decide).toEqual([]);
    expect(ask({ q: "It passed review after two send-backs." }).code).toBe(0);
  });
  it("refuses three with four logged (D-T907m): the designer's own counts", () => {
    logged("review", "review", "designer", "review");
    expect(ask({ q: "It passed review after three send-backs." }).err).toContain("the log has 4 send-backs for this branch (3 review, 1 designer). Say 4");
    expect(ask({ q: "Passed.", rec: "Merge: the reviewer sent it back three times" }).err).toContain("Say 4");
    expect(ask({ q: "It passed review after four send-backs: three review send-backs and one designer send-back." }).code).toBe(0);
  });
  it("refuses a count, or none, where the log says otherwise", () => {
    expect(ask({ q: "It was sent back once." }).err).toContain("the log has 0 send-backs for this branch. Say 0");
    logged("conflict");
    expect(ask({ q: "Passed with no send-backs." }).err).toContain("the log has 1 send-back for this branch (1 conflict). Say 1");
  });
  it("refuses words that contradict the log beside the right number, and 'more than' the number logged", () => {
    logged("review", "review");
    expect(ask({ q: "There were no send-backs. There were two send-backs." }).err).toContain('it says "no send-backs"');
    expect(ask({ q: "Review passed after one send-back. One send-back, for a missed check." }).err).toContain('it says "one send-back"');
    expect(ask({ q: "T1 has been sent back three times." }).err).toContain('it says "sent back three times"');
    expect(ask({ q: "Review passed after two review send-backs and two designer send-backs." }).err).toContain("Say 2");
    expect(ask({ q: "Review passed after a total of one send-back." }).err).toContain('it says "one send-back"');
    expect(ask({ q: "It took more than two send-backs." }).err).toContain('it says "more than two send-backs"');
    const r = ask({ q: "At least two send-backs: two review send-backs, no designer send-backs." });
    expect(r.code, r.err).toBe(0);
  });
  it("adds up parts, takes 'past three' from three up, and counts one send-back of two cards once", () => {
    logged("review", "review", "pictures");
    expect(ask({ q: "Two review send-backs and one send-back for pictures." }).code).toBe(0);
    expect(ask({ id: "D-T1p", q: "Review passed after two for wording and one send-back for pictures." }).code).toBe(0);
    expect(ask({ id: "D-T1q", q: "Review: one send-back for pictures." }).err).toContain("Say 3");
    expect(ask({ id: "D-T1n", q: "It is past three send-backs." }).code).toBe(0);
    write(data("metrics/events.jsonl"), ["T1", "T2"].map(code => JSON.stringify({ at: "2026-12-24T01:00:00.000Z", kind: "back", code, member: "eng1", branch: "t1-card", why: "review" })).join("\n") + "\n");
    expect(ask({ id: "D-T1o", q: "Passed after one send-back." }).code).toBe(0);
    // two at one moment for two reasons are two
    write(data("metrics/events.jsonl"), ["review", "pictures"].map(why => JSON.stringify({ at: "2026-12-24T01:00:00.000Z", kind: "back", code: "T1", member: "eng1", branch: "t1-card", why })).join("\n") + "\n");
    expect(ask({ id: "D-T1r", q: "T1's review passed after one send-back." }).err).toContain("Say 2");
  });
  // each from a question that really went up, with two send-backs logged; read by the check ask calls
  it.each([
    "Dry run on 363 send-backs, 0 refused.",
    "Members spend 8 on a send-back round.",
    "It rings you when a card reaches three send-backs.",
    "Sent back three times since your Good.",
    "It would have refused 3 of 550 past send-backs.",
    "It passed review.",
    // a card about send-backs, or another card's
    "I still ask you after three send-backs on a card.",
    "A card sent back twice now goes to a stronger model.",
    "It counts one send-back per review.",
    "It adds one line to send-back notes.",
    "This card removes three send-backs from every merge.",
    "Cuts 3 send-backs a day.",
    "One send-back costs 12 minutes.",
    "After 2 rounds, no more send-backs.",
    "T915 had three send-backs.",
    "T915 has been sent back three times.",
    "D-T915m's review passed after one send-back, with two logged.",
    "D-T915m went up wrong: it had one send-back.",
    "Review now stops at three send-backs.",
    "The review ends after three send-backs.",
  ])("reads no count of its own in: %s", q => {
    expect(backsRefusal(q, [{ why: "review" }, { why: "review" }], ["T1"])).toBe("");
  });
});

describe("2: one refusal names every point outside the change", () => {
  const finding = (n: number, at: string) => `# Finding ${n}\n\n**Location:** ${at}\n\n**Impact:** Bad.\n`;
  function reviewed(findings: string, ...verdict: string[]) {
    write(dir + "/out.json", { is_error: false, total_cost_usd: 1, duration_ms: 1, result: findings });
    fs.writeFileSync(dir + "/claude", `#!/bin/sh\ncat "${dir}/out.json"\n`, { mode: 0o755 });
    const r = node("security-review", "T1");
    expect(r.code, r.err).toBe(0);
    const v = node("security-review", "T1", "--verdict", git("rev-parse", "HEAD").trim(), "disputed", ...verdict, "Real, but main's code.");
    expect(v.code, v.err).toBe(0);
  }
  const OUT = finding(1, "`core/next.mjs:20–25, 30`") + "\n" + finding(2, "`core/tool-guard.mjs:7`");
  beforeEach(() => branch("core/permission.mjs"));

  it("every location and the option's words at once, and the question put right from it goes up", () => {
    reviewed(OUT);
    const r = ask();
    expect(r.code).toBe(1);
    expect(r.err).toContain("core/next.mjs:20-25,30 (Finding 1), core/tool-guard.mjs:7 (Finding 2)");
    expect(r.err).toContain("copy each location exactly as it is written here");
    expect(r.err).toContain(`"${LISTED}" (those words in options and in rec)`);
    const ok = ask({ q: "Left as on main: core/next.mjs:20-25,30 (Finding 1), core/tool-guard.mjs:7 (Finding 2).", options: [LISTED, "Hold"], rec: LISTED });
    expect(ok.code, ok.err).toBe(0);
  });
  it("only what is missing: a named location isn't named again, nor right words asked for", () => {
    reviewed(OUT);
    const one = ask({ q: "Left: core/next.mjs:20-25,30.", options: [LISTED, "Hold"], rec: LISTED });
    expect(one.err).toContain("doesn't name core/tool-guard.mjs:7 (Finding 2)");
    expect(one.err).not.toContain("core/next.mjs");
    expect(one.err).not.toContain("the option it recommends");
    const words = ask({ q: "Left: core/next.mjs:20-25,30 and core/tool-guard.mjs:7." });
    expect(words.err).toContain(`"${LISTED}" (those words in options and in rec)`);
    expect(words.err).not.toContain("doesn't name");
  });
  it("beside a dispute the designer hasn't ruled on, not after it", () => {
    reviewed(finding(1, "`core/permission.mjs:10`") + "\n" + finding(2, "`core/tool-guard.mjs:7`"), "--rec", "fix");
    const r = ask();
    expect(r.err).toContain("must dismiss the finding");
    expect(r.err).toContain("doesn't name core/tool-guard.mjs:7 (Finding 2)");
    expect(r.err).toContain(LISTED);
  });
  it("its look says nothing of them again", () => {
    reviewed(OUT);
    const r = ask({}, "--look", JSON.stringify({ id: "L-T1", title: "Permissions (T1)", what: "See it.", link: "http://localhost:4777/", feature: "Board" }));
    expect(r.code).toBe(1);
    expect(r.err.match(/core\/next\.mjs:20-25,30/g)).toHaveLength(1);
  });
});

describe("3: ringmaster answer is the last command of its call, one per call", () => {
  const refused = (cmd: string, why: RegExp, ...calls: string[]) => {
    const f = fixInPlace(cmd);
    expect(f.deny, cmd).toMatch(why);
    expect(f.calls).toEqual(calls);
    for (const c of calls) expect(fixInPlace(c), c).toEqual({});
  };
  it("refuses a command after it, and a second answer, with the calls to send", () => {
    refused(`ringmaster answer D-T1m && ringmaster next hold T2 "after D-T1m"`, /ringmaster answer must be the last command of its call, one per call/, "ringmaster answer D-T1m", `ringmaster next hold T2 "after D-T1m"`);
    refused(`cd /x && ringmaster answer D1; ringmaster answer D2`, /two in one call/, "cd /x && ringmaster answer D1", "cd /x && ringmaster answer D2");
    refused(`ringmaster answer --hold D1 "waits" || echo failed`, /last command/, `ringmaster answer --hold D1 "waits"`, "echo failed");
    refused(`node core/answer.mjs D1; ls`, /last command/, "node core/answer.mjs D1", "ls");
  });
  it("refuses it in a loop, in a script, in the background, and piped", () => {
    expect(fixInPlace(`for i in D1 D2; do ringmaster answer $i; done`).deny).toMatch(/in a call without/);
    expect(fixInPlace(`bash -c "ringmaster answer D1; ls"`).deny).toMatch(/on its own, one per call/);
    refused(`ringmaster answer D1 &`, /in the foreground/, "ringmaster answer D1");
    refused(`ringmaster answer D1 | tail -1`, /Don't pipe/, "ringmaster answer D1");
  });
  it("refuses one piped into another, or inside a $(…) or backquotes", () => {
    refused(`ringmaster reply eng2 "go" && ringmaster answer D1 | ringmaster merge feature/x D2`, /Don't pipe one/, `ringmaster reply eng2 "go" && ringmaster answer D1`, "ringmaster merge feature/x D2");
    refused(`echo "$(ringmaster answer D1)" && ringmaster answer D2`, /not inside a \$\(…\) or backquotes/, "ringmaster answer D1");
    refused("echo `ringmaster answer D1`", /not inside a/, "ringmaster answer D1");
    // its exit is hidden whatever it is piped into; one subshell holding the pipe is refused, not taken apart for ever
    refused(`ringmaster answer D1 | cat`, /Don't pipe ringmaster answer into cat/, "ringmaster answer D1");
    refused(`(ringmaster answer D1 | tee x.log)`, /Don't pipe ringmaster answer into tee/, "ringmaster answer D1");
    for (const c of [`(ringmaster answer D1 | ringmaster answer D2)`, `( ( ringmaster answer D1 | ringmaster merge f D2 ) )`]) refused(c, /Don't pipe one/);
    // a heredoc whose tag isn't quoted runs what is in it
    refused("cat > n.md <<EOF\nit's `ringmaster answer D1`\nEOF", /not inside a/, "ringmaster answer D1");
    // text that only mentions one isn't run
    for (const c of ["cat >> notes.md <<'EOF'\nThen run `ringmaster answer D1`.\nEOF", "cat <<EOF\nrun \\`ringmaster answer D1\\`\nEOF", "echo 'see $(ringmaster answer D1)' && ringmaster answer D2", `ringmaster answer "$(cat id.txt)"`]) expect(fixInPlace(c), c).toEqual({});
  });
  it("what acts on the answer may go before it, joined by &&", () => {
    for (const c of [`ringmaster answer D1`, `cd /x && ringmaster answer D1`, `ringmaster reply eng2 "go on" && ringmaster answer D1`, `ringmaster say T1 "ringmaster answer D1; then go" && ls`, `ringmaster answer --help; ls`])
      expect(fixInPlace(c), c).toEqual({});
    refused(`ringmaster reply eng2 "go on"; ringmaster answer D1`, /Join each command before ringmaster answer to the next with &&/, `ringmaster reply eng2 "go on" && ringmaster answer D1`);
  });
});

it("4: the PM's playbook names the command check in plain words", () => {
  expect(fs.readFileSync(ROOT + "/playbook/PM.md", "utf8")).toContain('call the command check "the check that runs before each of my commands", never "guard" or "hook"');
});
