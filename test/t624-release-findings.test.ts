// T624: CodeRabbit's four Major findings on the v0.42.0 release. (1) A Codex run that exits non-zero with nothing on
// stdout but did work (made its picture, changed the folder's files or commits) still counts (core/codex.mjs). (2) A
// queued card whose paired look left the queue lands on the head that look's logged clear carries, never on a newer head
// merge-heads.json kept for the same look id (core/merge.mjs). (3) The guard's && never lands after a # comment, and (4) a
// heredoc write is joined by an && on its first line, not its closing new line (core/tool-guard.mjs).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readRuns } from "../core/codex.mjs";
import { fixInPlace, lineCommands, partText } from "../core/tool-guard.mjs";
import { CORE, repo as harnessRepo, state, env as harnessEnv, data as harnessData, write as harnessWrite, config, git } from "./helpers/harness";

describe("(1) a Codex run with nothing on stdout that did work still counts", () => {
  let dir: string, repo: string, fake: string;
  const env = () => {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && k !== "REPORT_NAME" && k !== "CODEX_BIN") e[k] = v;
    return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", CODEX_BIN: fake, REPORT_NAME: "eng1" };
  };
  const data = (rel: string) => path.join(repo, ".ringmaster", rel);
  const put = (file: string, value: string | Buffer) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); };
  const codex = (args: string[]) => spawnSync("node", [CORE + "/codex.mjs", ...args], { env: env(), encoding: "utf8", cwd: repo });
  const runs = () => readRuns(path.join(repo, ".ringmaster"));
  /** The stand-in codex: runs `body` (sh) with nothing on stdout, then exits 1. */
  const standIn = (body: string) => { put(fake, `#!/bin/sh\n${body}\necho "ERROR: stream disconnected" >&2\nexit 1\n`); fs.chmodSync(fake, 0o755); };
  function png() {
    const crc = (b: Buffer) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
    const chunk = (kind: string, body: Buffer) => { const l = Buffer.alloc(4), c = Buffer.alloc(4), k = Buffer.from(kind); l.writeUInt32BE(body.length); c.writeUInt32BE(crc(Buffer.concat([k, body]))); return Buffer.concat([l, k, body, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(4, 0); ihdr.writeUInt32BE(4, 4); ihdr[8] = 8; ihdr[9] = 2;
    const rows = Buffer.concat(Array.from({ length: 4 }, (_, y) => Buffer.from([0, ...Array.from({ length: 12 }, (_, x) => (x * 20 + y * 30) % 256)])));
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
  }

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t624-"));
    repo = dir + "/proj";
    fake = dir + "/codex";
    fs.mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "feature/t5-t6-card", repo]);
    // the data folder and the pictures' folder are ignored: only the signal under test can see the run's work
    put(path.join(repo, ".gitignore"), ".ringmaster/\nout/\n");
    execFileSync("git", ["-C", repo, "add", ".gitignore"]);
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"]);
    put(data("config.json"), JSON.stringify({ name: "proj", dataDir: ".ringmaster" }));
    put(data("tasks/T5-card.md"), "# T5: A card\n\nTarget: something.\n");
    put(data("tasks/T6-boombox.md"), "# T6: Boombox\n\nTarget: x.\nImage reference: refs/ref.png — controls brushwork\nCodex: 5 runs, medium\n");
    put(path.join(repo, "refs/ref.png"), png());
    put(path.join(repo, "prompt.txt"), "Draw the boombox.\n");
    put(dir + "/sample.png", png());
    fs.mkdirSync(path.join(repo, "out"), { recursive: true });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("an image run that made its picture and then died counts, with its outcome on record", () => {
    standIn(`for last in "$@"; do :; done\nout=$(printf '%s\\n' "$last" | sed -n 's/^Make exactly one image and save it as \\(.*\\)\\.$/\\1/p')\ncp "${dir}/sample.png" "$out"`);
    const r = codex(["T6", "--out", "out/a.png", "--prompt-file", "prompt.txt", "--"]);
    expect(fs.existsSync(path.join(repo, "out/a.png"))).toBe(true);
    expect(r.stderr).not.toContain("failed at start");
    expect(runs()[0].failedAtStart).toBeUndefined();
    expect(runs()[0].outcome).toBe("image");
  });

  it("a run that changed a file counts", () => {
    standIn(`echo changed > "${repo}/.gitignore"`);
    const r = codex(["T5", "--", "explore"]);
    expect(r.stderr).not.toContain("failed at start");
    expect(runs()[0].failedAtStart).toBeUndefined();
  });

  it("a run that made a new file counts", () => {
    standIn(`echo x > "${repo}/new.txt"`);
    codex(["T5", "--", "a"]);
    expect(runs()[0].failedAtStart).toBeUndefined();
  });

  it("a run that made a commit counts", () => {
    standIn(`git -C "${repo}" -c user.name=t -c user.email=t@t commit -q --allow-empty -m codex`);
    codex(["T5", "--", "b"]);
    expect(runs()[0].failedAtStart).toBeUndefined();
  });

  it("a run that did nothing with nothing on stdout is still a failed start (T615)", () => {
    standIn(":");
    const r = codex(["T5", "--", "explore"]);
    expect(r.stderr).toContain("Codex failed at start");
    expect(runs()[0].failedAtStart).toBe(true);
  });
});

describe("(2) a gone look's approval and head come from the same answer", () => {
  const BRANCH = "feature/t50-dock";
  const ARGS = [BRANCH, "D-T50m", "--feature", "--expect", "Merge", "--look-expect", "Good"];
  const QUEUED = new Date(Date.now() - 60_000).toISOString();
  const check = () => { const r = spawnSync("node", [`${CORE}/merge.mjs`, ...ARGS, "--check"], { env: harnessEnv({ RINGMASTER_MERGE_NO_SYNC: "1" }), encoding: "utf8", cwd: harnessRepo }); return { code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() }; };
  const short = (ref: string) => git("rev-parse", "--short=10", ref).trim();
  const answered = (approved: boolean, head: string) => { const when = new Date().toISOString(); fs.appendFileSync(harnessData("metrics/events.jsonl"), JSON.stringify({ at: when, kind: "answered", id: "L-T50", answered: when, cleared: when, approved, branch: BRANCH, head }) + "\n"); };
  let h1: string;

  beforeEach(() => {
    config({ landing: true });
    git("init", "-q", "-b", "main");
    fs.writeFileSync(harnessRepo + "/.gitignore", ".ringmaster/\n");
    git("add", ".gitignore"); git("commit", "-qm", "init");
    git("checkout", "-qb", BRANCH);
    fs.writeFileSync(harnessRepo + "/dock.txt", "dock\n");
    git("add", "dock.txt"); git("commit", "-qm", "T50 step 1: the dock");
    h1 = short(BRANCH);
    git("checkout", "-q", "main");
    fs.mkdirSync(harnessData("metrics"), { recursive: true });
    fs.writeFileSync(harnessData("metrics/events.jsonl"), "");
    harnessWrite(`${state}/held-merges.json`, [{ branch: BRANCH, id: "D-T50m", args: ARGS, answers: { "D-T50m": "Merge", "L-T50": "Good" }, on: "main", at: QUEUED, q: "abcd1234" }]);
    // the decide carries no head of its own: the look's is the one approved
    harnessWrite(harnessData("decisions.json"), { decide: [{ id: "D-T50m", title: "Merge the dock (T50)?", kind: "feature" }], look: [], run: [] });
    harnessWrite(harnessData("decisions-answers.json"), { "D-T50m": "Merge" });
  });

  it("refuses a rewrite whose newer head merge-heads.json kept, after a Good logged at the old head", () => {
    answered(true, h1);
    // the branch rewritten (H2), the look posted again at H2 and answered Needs work, its event lost: only the kept head says so
    git("checkout", "-q", BRANCH);
    git("commit", "-q", "--amend", "-m", "T50 step 1: the dock, rewritten");
    git("checkout", "-q", "main");
    const h2 = short(BRANCH);
    harnessWrite(`${state}/merge-heads.json`, { [BRANCH]: { head: h2, id: "L-T50", at: new Date().toISOString() } });
    const r = check();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(h1);
  });

  it("lands on the head the approving clear logged", () => {
    answered(true, h1);
    const r = check();
    expect(r.code, r.err).toBe(0);
    expect(JSON.parse(r.out.split("\n").pop()!).sha).toBe(git("rev-parse", BRANCH).trim());
  });
});

describe("(3) the guard's && never lands after a # comment", () => {
  it("joins a commented scratch write to the gate before its comment", () => {
    const r = fixInPlace(`printf x > /tmp/draft # draft\nringmaster withdraw D-x "why"`) as { command?: string };
    expect(r.command).toBe(`printf x > /tmp/draft && ringmaster withdraw D-x "why"`);
    const doc = fixInPlace(`cat > /tmp/a.json <<'EOF' # the draft\n{}\nEOF\nringmaster withdraw D-x "why"`) as { command?: string };
    expect(doc.command).toBe(`cat > /tmp/a.json <<'EOF' &&\n{}\nEOF\nringmaster withdraw D-x "why"`);
  });

  it("the commands the guard lists to send instead carry no comment before an &&", () => {
    const r = fixInPlace(`cd /x # here\nprintf x > core/a.mjs; ringmaster merge fix/x`) as { deny?: string };
    expect(r.deny).toContain("cd /x && printf x > core/a.mjs");
    expect(r.deny).not.toContain("# here");
  });

  it("partText keeps a # inside quotes and a heredoc's body", () => {
    const s = `echo 'a # b' > /tmp/x # c`;
    expect(partText(s, lineCommands(s)[0]).trim()).toBe(`echo 'a # b' > /tmp/x`);
    const d = `cat > /tmp/a <<'EOF'\n# kept\nEOF`;
    expect(partText(d, lineCommands(d)[0])).toBe(d);
  });
});

describe("(4) a heredoc write before a gate is joined by an && on its first line", () => {
  const S = "/tmp/claude-1000/x/scratchpad";
  it("names the call with a heredoc ended by its closing new line joined, so a failed write stops the gate", () => {
    for (const gate of [`ringmaster withdraw D-x "why"`, `ringmaster merge fix/x`, `ringmaster ask "$(cat ${S}/a.json)"`]) {
      const r = fixInPlace(`cat > ${S}/a.json <<'EOF'\n{}\nEOF\n${gate}`) as { command?: string; deny?: string };
      expect(r.command, gate).toBe(`cat > ${S}/a.json <<'EOF' &&\n{}\nEOF\n${gate}`);
      expect(r.deny).toMatch(/&& \(T364\)/);
    }
  });

  it("passes a heredoc already joined on its first line as sent, and reads it as one command", () => {
    const c = `cd /tmp && cat > ${S}/a.json <<'EOF' &&\n{"q":"a; b"}\nEOF\nringmaster withdraw D-x "why"`;
    expect(fixInPlace(c)).toEqual({});
    const parts = lineCommands(c);
    expect(parts.map((p: { sep: string }) => p.sep)).toEqual(["&&", "&&", ""]);
    expect(partText(c, parts[1]).trim()).toBe(`cat > ${S}/a.json <<'EOF' \n{"q":"a; b"}\nEOF`);
    // the guard's own advice for another heredoc (python3 - <<EOF &&) passes when sent
    expect(fixInPlace(`python3 - <<'EOF' &&\nprint(1)\nEOF\nringmaster ask "$(cat ${S}/a.json)"`)).toEqual({});
  });

  it("names the joined call for a heredoc closed by its new line, then a command joined by &&, before ask (it passed before T624; review 1)", () => {
    const r = fixInPlace(`cat > /tmp/d.json <<'EOF'\n{"id":"D1"}\nEOF\nringmaster next category T1 feature && ringmaster ask "$(cat /tmp/d.json)"`) as { command?: string; deny?: string };
    expect(r.deny).toContain("Join each command before ringmaster ask");
    expect(r.command).toBe(`cat > /tmp/d.json <<'EOF' &&\n{"id":"D1"}\nEOF\nringmaster next category T1 feature && ringmaster ask "$(cat /tmp/d.json)"`);
    // a ; among them is still refused, as before
    expect((fixInPlace(`cat > /tmp/d.json <<'EOF'\n{}\nEOF\nringmaster next category T1 feature; ringmaster ask "$(cat /tmp/d.json)"`) as { deny?: string }).deny).toBeTruthy();
  });

  it("still refuses a heredoc joined by || before a gate", () => {
    expect((fixInPlace(`cat > ${S}/a.json <<'EOF' ||\n{}\nEOF\nringmaster withdraw D-x "why"`) as { deny?: string }).deny).toBeTruthy();
  });
});
