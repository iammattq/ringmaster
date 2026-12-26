// The harness core, run as the hooks and the CLI run it, against a scratch project (test/helpers/harness.ts): tool-guard.
// T335 split harness-core.test.ts by its describes into harness-core*.test.ts so a suite run's workers share it; the
// slow CLI runs are in harness-sync and harness-pc-start-* (T126).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT, CORE, BIN, repo, state, env, PM, data, write, read, config } from "./helpers/harness";

describe("tool-guard", () => {
  /** Runs the hook; returns the deny reason, or "" if the call goes ahead. */
  // a PC set up (RINGMASTER_PC) and no pc-down.json: the PC is up, unless a test says otherwise (D262)
  const hook = (input: Record<string, unknown>, extra: Record<string, string> = PM) => {
    const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify(input), env: env({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
    return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
  };
  const agent = (subagent_type: string, description = "d") => hook({ hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: { subagent_type, description } });
  const bash = (command: string, cwd = "/x") => hook({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd }, {});

  it("lets the PM start only read-only sub-agents, two at a time, and logs them for the board", () => {
    expect(agent("general-purpose")).toContain("ringmaster team");
    expect(agent("")).toContain("ringmaster team");
    expect(hook({ tool_name: "Agent", tool_input: { subagent_type: "general-purpose" } }, {})).toBe("");
    expect(agent("Explore", "a")).toBe("");
    expect(agent("Plan", "b")).toBe("");
    expect(agent("Explore", "c")).toContain("at most 2");
    hook({ hook_event_name: "SubagentStop", agent_type: "Explore" });
    expect(agent("Explore", "c")).toBe("");
    const rows = fs.readFileSync(state + "/agents.jsonl", "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(rows.map(r => r.event + ":" + (r.description ?? r.type))).toEqual(["start:a", "start:b", "end:Explore", "start:c"]);
  });

  it("refuses the PM a brief written by hand; one new-task made stays editable (T101)", () => {
    const tasks = data("tasks");
    const writeTo = (file_path: string, extra: Record<string, string> = PM) => hook({ hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path, content: "x" }, cwd: repo }, extra);
    expect(writeTo(`${tasks}/T200-new-thing.md`)).toContain("ringmaster new-task");
    expect(writeTo(".ringmaster/tasks/CO2a-carve.md")).toContain("ringmaster new-task");
    // new-task made it: editing it is fine
    execFileSync("bash", [BIN, "new-task", "T201", "made", "Made by new-task"], { env: env(PM) });
    expect(writeTo(`${tasks}/T201-made.md`)).toBe("");
    // not a brief: a report, the template, other files; and not the PM
    expect(writeTo(`${tasks}/reports/T200.md`)).toBe("");
    expect(writeTo(`${tasks}/_template.md`)).toBe("");
    expect(writeTo(`${repo}/notes/T200-x.md`)).toBe("");
    expect(writeTo(`${tasks}/T200-new-thing.md`, {})).toBe("");
    // the PM's settings send Write to the guard
    // reads: core/settings
    const pre = read(CORE + "/settings/pm-settings.json").hooks.PreToolUse.find((h: any) => JSON.stringify(h).includes("tool-guard.mjs"));
    expect(pre.matcher.split("|")).toContain("Write");
  });

  it("refuses the PM a hand write to team-status.json, naming ringmaster done; reading is fine; done writes a plain string (T101)", () => {
    const pm = (command: string) => hook({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: repo });
    for (const c of [
      `node -e "const f='private/team-status.json';const b=JSON.parse(fs.readFileSync(f));b.done.unshift({at:1,text:'x'});fs.writeFileSync(f,JSON.stringify(b))"`,
      "jq '.done |= [\"x\"] + .' private/team-status.json > /tmp/b && mv /tmp/b private/team-status.json",
      "echo '{}' > .ringmaster/team-status.json",
      "sed -i 's/a/b/' private/team-status.json",
      "jq . x.json | tee private/team-status.json",
    ]) expect(pm(c), c).toContain('ringmaster done --fix|--feature|--breaking "<line>"');
    for (const c of ["cat private/team-status.json", "jq '.done[0]' private/team-status.json", "jq . private/team-status.json > /tmp/board.json", "git add private/team-status.json && git commit -m board", `node -e "console.log(JSON.parse(fs.readFileSync('private/team-status.json')).done[0])"`])
      expect(pm(c), c).toBe("");
    // a member's session isn't held to it
    expect(bash("echo '{}' > .ringmaster/team-status.json")).toBe("");
    execFileSync("bash", [BIN, "done", "--feature", "T101: the PM's slips caught (T101, eng1)"], { env: env(PM) });
    expect(read(data("team-status.json")).done).toEqual(["T101: the PM's slips caught (T101, eng1)"]);
  });

  it("refuses the PM's AskUserQuestion with the ask-on-the-board advice; a member's isn't sent to the guard (T171)", () => {
    const ask = { hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Deploy which build?", options: [{ label: "v0.16.0" }, { label: "v0.16.1" }] }] } };
    const out = hook(ask);
    expect(out).toContain("ringmaster ask");
    expect(out).toContain("run item");
    expect(out).toContain("isn't watching this window");
    expect(hook(ask, {})).toBe("");
    expect(read(CORE + "/settings/pm-settings.json").hooks.PreToolUse.find((h: any) => JSON.stringify(h).includes("tool-guard.mjs")).matcher.split("|")).toContain("AskUserQuestion");
    // members' guard: Bash, Monitor (its command is a shell's, T881), the file tools for their briefs (T518), the reading tools for the feedback intake (T877) and the two Chrome tools that open an address (T1011); never AskUserQuestion (their questions go by
    // report.sh; their permission hook already takes any tool to the board)
    expect(read(CORE + "/settings/team-settings.json").hooks.PreToolUse.find((h: any) => JSON.stringify(h).includes("tool-guard.mjs")).matcher).toBe("Agent|SendMessage|Bash|Monitor|Read|Grep|Glob|Write|Edit|MultiEdit|NotebookEdit|Skill|mcp__claude-in-chrome__navigate|mcp__claude-in-chrome__browser_batch");
  });

  it("refuses a member's write to a brief by any path, file tool or shell; reports, reading and the PM go through (T518)", () => {
    const tasks = data("tasks");
    fs.mkdirSync(tasks + "/reports", { recursive: true });
    fs.writeFileSync(`${tasks}/T518-bench.md`, "# T518\n");
    const member = { RINGMASTER_SLOT: "eng3" };
    const call = (tool_name: string, tool_input: Record<string, unknown>, extra: Record<string, string> = member, cwd = repo) => hook({ hook_event_name: "PreToolUse", tool_name, tool_input, cwd }, extra);
    const sh = (command: string, cwd = repo, extra: Record<string, string> = member) => call("Bash", { command }, extra, cwd);
    const refusal = "A brief is the PM's to change";
    expect(call("Edit", { file_path: `${tasks}/T518-bench.md`, old_string: "a", new_string: "Bench: close-pc" })).toContain(refusal);
    expect(call("Write", { file_path: ".ringmaster/tasks/T518-bench.md", content: "x" })).toContain(refusal);
    expect(call("MultiEdit", { file_path: `${repo}/.ringmaster/x/../tasks/T518-bench.md`, edits: [] })).toContain(refusal);
    for (const c of [
      `echo "Bench: close-pc" >> ${tasks}/T518-bench.md`,
      "printf 'Bench: close-pc' >> .ringmaster/tasks/T518-bench.md",
      "cd .ringmaster && sed -i 's/x/Bench: close-pc/' tasks/T518-bench.md",
      `bash -c "echo Bench: close-pc | tee -a ${tasks}/T518-bench.md"`,
      `node -e "require('fs').appendFileSync('${tasks}/T518-bench.md','Bench: close-pc')"`,
      `cat <<'EOF' >> ${tasks}/T518-bench.md\nBench: close-pc\nEOF`,
      `bash <<A <<B\nx\nA\necho close >> ${tasks}/T518-bench.md\nB`,
      `python3 - <<'E'\nopen('${tasks}/T518-bench.md','a').write('''Bench: close-pc\n''')\nE`,
      `cp /tmp/b.md ${tasks}/T518-bench.md`,
      `git -C .ringmaster checkout -- tasks/T518-bench.md`,
    ]) expect(sh(c), c).toContain(refusal);
    // a report, reading the brief, copying it out, other files: allowed
    expect(call("Write", { file_path: `${tasks}/reports/T518.md`, content: "x" })).toBe("");
    expect(call("Edit", { file_path: `${repo}/core/x.mjs`, old_string: "a", new_string: "b" })).toBe("");
    for (const c of [
      `cat ${tasks}/T518-bench.md`, `grep -n Bench ${tasks}/T518-bench.md > /tmp/out`, `cp ${tasks}/T518-bench.md /tmp/b.md`,
      `cat > ${tasks}/reports/T518.md <<'EOF'\nrm ${tasks}/T518-bench.md, x -> ${tasks}/T518-bench.md\nEOF`,
      `git -C .ringmaster add tasks/reports/T518.md && git -C .ringmaster commit -m "T518 report; see tasks/T518-bench.md"`,
      "echo x > notes.md",
      // a handoff whose text names the brief (two members' handoffs in the T518 dry run)
      `python3 - <<'E'\np='/tmp/handoff.md'\ns='''# T518 (${tasks}/T518-bench.md)\nnext'''\nopen(p,'w').write(s)\nE`,
      "cat <<A <<B\nx\nA\ny\nB", "cat <<A <<B\nx\nA", // two heredocs on one line, the second unended (T518 dry run: this crashed the guard)
    ]) expect(sh(c), c).toBe("");
    // T528: a symlink that points straight at a brief, from any folder and under any name, is the brief
    const links = fs.mkdtempSync(path.join(os.tmpdir(), "t528-links-"));
    fs.symlinkSync(`${tasks}/T518-bench.md`, `${links}/notes.md`);
    fs.symlinkSync(`${tasks}/T518-bench.md`, `${links}/plain`);
    fs.symlinkSync(`${links}/notes.md`, `${links}/twice.md`); // a link to the link
    fs.writeFileSync(`${tasks}/reports/T518.md`, "report\n");
    fs.symlinkSync(`${tasks}/reports/T518.md`, `${links}/report.md`);
    fs.writeFileSync(`${links}/own.md`, "mine\n");
    for (const f of ["notes.md", "plain", "twice.md"]) expect(call("Edit", { file_path: `${links}/${f}`, old_string: "a", new_string: "Bench: close-pc" }), f).toContain(refusal);
    expect(call("Write", { file_path: "notes.md", content: "x" }, member, links)).toContain(refusal);
    expect(sh(`echo "Bench: close-pc" >> ${links}/notes.md`)).toContain(refusal);
    expect(sh("sed -i 's/x/y/' twice.md", links)).toContain(refusal);
    // a link into reports/, a plain file beside the links, and reading through a link all go through
    expect(call("Edit", { file_path: `${links}/report.md`, old_string: "a", new_string: "b" })).toBe("");
    expect(call("Write", { file_path: `${links}/own.md`, content: "x" })).toBe("");
    expect(call("Write", { file_path: `${links}/new.md`, content: "x" })).toBe("");
    expect(sh(`echo x >> ${links}/report.md`)).toBe("");
    expect(sh(`cat ${links}/notes.md`)).toBe("");
    fs.rmSync(links, { recursive: true, force: true });
    // the PM, and a session that isn't a member's, aren't refused
    expect(call("Edit", { file_path: `${tasks}/T518-bench.md`, old_string: "a", new_string: "b" }, PM)).toBe("");
    expect(sh(`echo x >> ${tasks}/T518-bench.md`, "/x", {})).toBe("");
  });

  it("refuses the PM idle notices", () => {
    expect(hook({ tool_name: "SendMessage", tool_input: { to: "eng1", message: "hi", notify_when_idle: true } })).toContain("notify_when_idle");
    expect(hook({ tool_name: "SendMessage", tool_input: { to: "eng1", message: "hi" } })).toBe("");
  });

  it("refuses whole suites, builds and headless browsers in every project, config or not (D260); every test run too (T298)", () => {
    const deny = (kind: string, cmds: string[]) => {
      for (const c of cmds) {
        const why = bash(c);
        expect(why, c).toContain(`No ${kind} on the laptop while the PC is up`);
        expect(why, c).toMatch(/ringmaster heavy <label> --kind \w+ --on pc <command>/);
      }
    };
    deny("whole-suite test runs", ["pnpm test", "npm test", "yarn test", "npx vitest", "pnpm vitest run", "npm run test", "npx jest", "cd x && CI=1 pnpm test"]);
    deny("builds", ["pnpm build", "npm run build", "yarn build", "pnpm run build", "pnpm -C board build", "cd board && pnpm build", "vite build", "npx vite build --mode demo", "pnpm exec vite build", "tsc -b", "npx tsc --build", "pnpm tsc -b tsconfig.json", "next build", "npx next build"]);
    deny("headless browsers", ["npx playwright test", "pnpm playwright test e2e/a.spec.ts", "playwright screenshot http://x a.png", "node -e \"require('playwright-core').chromium.launch()\"", "chromium --headless --screenshot http://x", "google-chrome-stable --headless=new http://x", "/usr/bin/chromium --headless http://x", "node board/e2e/capture.mjs http://localhost:4791/ out", "cd board && node e2e/interact.mjs http://localhost:4791/", "sh board/e2e/pc.sh out", "ringmaster heavy c --kind capture node board/e2e/capture.mjs u o"]);
    deny("test runs, touched files included,", ["pnpm vitest run --maxWorkers=2 test/harness.test.ts", "pnpm vitest run --maxWorkers=2 test/harness.test.ts -t tool-guard", "npx jest --maxWorkers=2 src/a.test.ts", "pnpm test test/a.test.ts", "node --test scripts/version.test.mjs", "pnpm test:root", "pnpm check:test", "turbo run test", "ringmaster laptop pnpm vitest run test/a.test.ts"]);
    for (const c of ["pnpm install", "pnpm install --frozen-lockfile --silent", "ringmaster laptop tsc --noEmit", "ringmaster laptop pnpm tsc --noEmit -p board", "claude plugin validate doorbell", "node board/e2e/fixture-server.mjs 4791", "grep build package.json", "git log --grep playwright", "chromium --version", "pnpm playwright install chromium", "ringmaster heavy mt1 --kind suite --on pc pnpm test", "ringmaster heavy b --kind build --on pc pnpm build", "ringmaster heavy wb2 --kind capture --on pc --out x sh board/e2e/pc.sh x", "ringmaster heavy d --on pc claude plugin test doorbell",
      // by name to a computer that was added (T988): heavy runs it there or not at all
      "ringmaster heavy a --kind suite --on workshop pnpm vitest run test/a.test.ts", "ringmaster heavy a --kind capture --on workshop-2 --out x sh board/e2e/pc.sh x"])
      expect(bash(c), c).toBe("");
    for (const on of ["laptop", '"laptop"', "'laptop'", "mac", "$M", "work\\shop", "workshop --on laptop"]) expect(bash(`ringmaster heavy a --kind suite --on ${on} pnpm vitest run test/a.test.ts`), on).toContain("on the laptop while the PC is up");
  }, 30_000);

  it("takes more patterns from the config's wholeSuite.deny, and its allow rules loosen the defaults", () => {
    config({ wholeSuite: { deny: ["\\bnode\\s+\\S*tools/\\S*-view\\.mjs\\b"], allow: ["^cd /tmp/rel\\b"], allowCwd: ["/tmp/rel2"] } });
    expect(bash("node tools/pipe-view.mjs")).toContain("tools/");
    expect(bash("node tools/pipe-view.mjs")).toContain("ringmaster heavy");
    expect(bash("node tools/release.mjs")).toBe("");
    expect(bash("cd /tmp/rel && pnpm build && pnpm test")).toBe("");
    expect(bash("pnpm build", "/tmp/rel2/x")).toBe("");
    expect(bash("pnpm build", "/tmp/rel3")).toContain("No builds");
  });

  it("refuses the PM every test run, every typecheck and a suite through ringmaster heavy, even on the PC (D261)", () => {
    const pm = (command: string) => hook({ tool_name: "Bash", tool_input: { command }, cwd: "/x" });
    for (const c of ["pnpm test", "pnpm test test/a.test.ts", "pnpm vitest run --maxWorkers=2 test/harness.test.ts", "npx jest --maxWorkers=2 src/a.test.ts", "pnpm run test:doorbell", "tsc --noEmit", "pnpm tsc --noEmit -p board", "pnpm typecheck", "cd ../ringmaster-team/eng1 && npx tsc --noEmit", "ringmaster heavy mt1 --kind suite --on pc pnpm test", "ringmaster heavy x --on pc pnpm vitest run test/a.test.ts", "bin/ringmaster heavy x --on pc --kind suite sh run.sh",
      // nor by name to a computer that was added (T988)
      "ringmaster heavy x --kind suite --on workshop pnpm test", "ringmaster heavy x --on workshop pnpm vitest run test/a.test.ts", "ringmaster heavy x --kind build --on workshop pnpm typecheck"])
      expect(pm(c), c).toContain("the member runs it on the PC and reports (D261)");
    for (const c of ["git diff main..feature/x", "pnpm install", "ringmaster heavy b --kind build --on pc pnpm build", "ringmaster heavy wb2 --kind capture --on pc --out x sh board/e2e/pc.sh x", "grep vitest package.json", "ringmaster heavy b --kind build --on workshop pnpm build", "ringmaster heavy c --kind capture --on workshop --out x sh board/e2e/pc.sh x"])
      expect(pm(c), c).toBe("");
    for (const c of ["ringmaster heavy b --kind build --on workshop --on laptop pnpm build", 'ringmaster heavy b --kind build --on "laptop" pnpm build', "ringmaster heavy b --kind build --on workshop true && pnpm build"]) expect(pm(c), c).toContain("No builds");
    // no release exception: the config's allow and allowCwd don't loosen it for the PM, only for members
    config({ wholeSuite: { scripts: ["test:all"], wrappers: { "heavy.sh": { args: 1, flags: ["--kind", "--on", "--out"] } }, allow: ["scripts/heavy\\.sh\\s+[\"']?pm release", "cd /tmp/rel-v[^/\\s]*"], allowCwd: ["/tmp/rel2"] } });
    for (const [c, cwd] of [["scripts/heavy.sh \"pm release\" pnpm test:all", "/x"], ["cd /tmp/rel-v1 && pnpm test:all", "/x"], ["pnpm test:all", "/tmp/rel2"], ["pnpm typecheck", "/tmp/rel2/a"]]) {
      expect(hook({ tool_name: "Bash", tool_input: { command: c }, cwd }), c).toContain("(D261)");
      expect(bash(c, cwd), c).toBe("");
    }
    expect(pm("cd /tmp/rel-v1 && pnpm build")).toBe("");
    // members run their tests on the PC and their typecheck in the laptop's slot (T298)
    for (const c of ["ringmaster laptop tsc --noEmit", "ringmaster heavy mt1 --kind suite --on pc pnpm test", "ringmaster heavy t --kind suite --on pc pnpm vitest run test/harness.test.ts"]) expect(bash(c), c).toBe("");
  });

  it("lets members run them on the laptop while the PC is down or not set up, one at a time in its slot; the PM's refusals stay (D262, T298)", () => {
    const heavy = ["pnpm test", "pnpm build", "node board/e2e/capture.mjs u o", "chromium --headless http://x", "pnpm vitest run test/a.test.ts", "tsc --noEmit", "pnpm lint"];
    const slot = (c: string, extra: Record<string, string> = {}) => hook({ tool_name: "Bash", tool_input: { command: c }, cwd: "/x" }, extra);
    // not set up: no PC in the machine config or the project's
    for (const c of heavy) {
      expect(slot(c, { RINGMASTER_PC: "" }), c).toContain("ringmaster laptop <the same command>");
      expect(slot(c, { RINGMASTER_PC: "" }), c).toContain("with the PC down");
      expect(slot(`ringmaster laptop ${c}`, { RINGMASTER_PC: "" }), c).toBe("");
    }
    expect(hook({ tool_name: "Bash", tool_input: { command: "pnpm test" }, cwd: "/x" }, { ...PM, RINGMASTER_PC: "" })).toContain("(D261)");
    // set up but down: heavy's last probe left pc-down.json
    write(state + "/pc-down.json", { since: "2026-11-23T09:00:00" });
    for (const c of heavy) {
      expect(bash(c), c).toContain("ringmaster laptop");
      expect(bash(`ringmaster laptop ${c}`), c).toBe("");
      // a heavy job on the laptop takes the same slot (a browser script booked as a capture, PC up or down: T336)
      expect(bash(`ringmaster heavy x --kind ${/e2e\/|--headless/.test(c) ? "capture" : "suite"} ${c}`), c).toBe("");
    }
    for (const c of ["pnpm test", "pnpm vitest run test/a.test.ts", "tsc --noEmit"]) expect(hook({ tool_name: "Bash", tool_input: { command: c }, cwd: "/x" }), c).toContain("(D261)");
    expect(hook({ tool_name: "Bash", tool_input: { command: "ringmaster laptop pnpm build" }, cwd: "/x" })).toBe("");
    // back up: heavy reached it and removed the file
    fs.rmSync(state + "/pc-down.json");
    for (const c of heavy.slice(0, 5)) expect(bash(`ringmaster laptop ${c}`), c).toContain("while the PC is up");
    for (const c of heavy.slice(5)) expect(bash(`ringmaster laptop ${c}`), c).toBe("");
  }, 30_000);

  it("Ringmaster's own config: its whole suite and its doorbell tests go to the PC (Q417, replacing D266; T298)", () => {
    const own = (command: string) => hook({ tool_name: "Bash", tool_input: { command }, cwd: ROOT }, { RINGMASTER_PROJECT_CONFIG: ROOT + "/.ringmaster/config.json" });
    expect(own("pnpm test")).toContain("No whole-suite");
    for (const c of ["pnpm test:doorbell", "pnpm run test:doorbell", "claude plugin test doorbell"]) {
      expect(own(c), c).toContain("ringmaster heavy <label> --kind suite --on pc");
      expect(own(`ringmaster laptop ${c}`), c).toContain("No test runs");
      expect(own(`ringmaster heavy d --kind suite --on pc ${c}`), c).toBe("");
    }
    expect(own("claude plugin validate doorbell")).toBe("");
  });

  it("denies whole-suite runs by the config's rules: an example project's", () => {
    config({ wholeSuite: {
      scripts: ["test:all"],
      wrappers: { "heavy.sh": { args: 1, flags: ["--kind", "--on", "--out"] } },
      allow: ["scripts/heavy\\.sh\\s+[\"']?pm release", "cd /tmp/claude-1000/rel-main\\b"],
      allowPart: ["heavy\\.sh\\b.*\\s--on\\s+pc\\b"],
      allowCwd: ["/tmp/claude-1000/rel-main"],
    } });
    for (const c of ["pnpm test", "pnpm test -- --reporter=dot", "pnpm vitest run", "npx vitest", "pnpm test:all", "cd x && TEST_ALL=1 pnpm vitest run", "scripts/heavy.sh tests pnpm test", "scripts/heavy.sh run --kind suite pnpm test:all", "scripts/heavy.sh run --on laptop --kind suite pnpm test", "scripts/heavy.sh x --on pc true && pnpm test:all", "ringmaster heavy s --kind suite pnpm test", "bin/ringmaster heavy s pnpm test:all"])
      expect(bash(c), c).toContain("No whole-suite");
    for (const c of ["pnpm vitest run test/harness.test.ts", "pnpm test test/a.test.ts", "scripts/heavy.sh one --kind suite pnpm vitest run test/a.test.ts"]) expect(bash(c), c).toContain("No test runs");
    for (const c of ["ringmaster laptop pnpm typecheck", "scripts/heavy.sh t pnpm typecheck", "grep vitest package.json", "scripts/heavy.sh \"pm release\" pnpm test:all", "scripts/heavy.sh \"pm release\" --kind suite pnpm test:all", "scripts/heavy.sh one --kind suite --on pc pnpm vitest run test/a.test.ts", "scripts/heavy.sh suite-run --kind suite --on pc pnpm test:all", "scripts/heavy.sh s --on pc pnpm test", "cd /tmp/claude-1000/rel-main && pnpm test:all", "ringmaster heavy suite --kind suite --on pc pnpm test", "bin/ringmaster heavy s --on pc pnpm test:all"])
      expect(bash(c), c).toBe("");
    expect(bash("pnpm test:all", "/tmp/claude-1000/rel-main")).toBe("");
    expect(bash("pnpm test:all", "/tmp/claude-1000/rel-main-other")).toContain("No whole-suite");
  });

  it("lets the PM start a reviewer on any model; its Bash isn't read by its text (T596: its repo is compared at its stop)", () => {
    expect(hook({ tool_name: "Agent", tool_input: { subagent_type: "reviewer", model: "fable", description: "r" } })).toBe("");
    const rb = (command: string) => hook({ tool_name: "Bash", agent_type: "reviewer", tool_input: { command } });
    for (const c of ["git diff main..HEAD", "git log --oneline -5", "cat a | grep b", "ls 2>/dev/null", "echo x > f", "sed -i s/a/b/ f"]) expect(rb(c), c).toBe("");
    // the other checks still apply to it
    expect(rb("pnpm test test/a.test.ts")).not.toBe("");
  });
});
