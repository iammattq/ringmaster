// T907: the gaps T887's rechecks and security reviews left (D-T887m). One describe per gap of the brief.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { leadCards } from "../core/back-branch.mjs";
import { captureLimit, namedPictures } from "../core/capture-limit.mjs";
import { briefFile } from "../core/self-review.mjs";
import { chainedGate, fixInPlace, gatePipedToTail } from "../core/tool-guard.mjs";
import { CORE, PM, config, data, env, git, repo, state, write } from "./helpers/harness";

const jsonl = (file: string) => { try { return fs.readFileSync(data(file), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const backs = () => jsonl("metrics/events.jsonl").filter(e => e.kind === "back");
const reply = (...a: string[]) => spawnSync("node", [CORE + "/reply.mjs", "--back", ...a], { env: env(PM), encoding: "utf8", cwd: repo });
const inbox = (who: string, lines: object[]) => write(data(`inbox/${who}.jsonl`), lines.map(l => JSON.stringify(l)).join("\n") + "\n");
const sentTo = (who: string) => jsonl(`inbox/${who}.jsonl`).filter(l => l.back);

describe("1: a send-back on a branch whose name has no card code", () => {
  const T4_ELSEWHERE = { kind: "done", branch: "feature/t4-z", text: "T4 landed" };
  beforeEach(() => write(state + "/sessions.json", { members: [], last: { eng5: { branch: "odd-name", task: "-" } } }));
  it("with no done on that branch it is refused, naming --card, never read as the member's done elsewhere", () => {
    inbox("eng5", [T4_ELSEWHERE]);
    for (const text of ["make it taller", "T4: make it taller", "T6: make it taller"]) {
      const r = reply("--why", "designer", "--branch", "odd-name", "eng5", text);
      expect([text, r.status, r.stderr]).toEqual([text, 2, expect.stringMatching(/odd-name.*--card <ID>.*Nothing recorded/)]);
    }
    expect([sentTo("eng5"), backs()]).toEqual([[], []]);
  });
  it("a done on that branch that names no card is none either", () => {
    inbox("eng5", [T4_ELSEWHERE, { kind: "done", branch: "odd-name", text: "landed it" }]);
    expect(reply("--why", "designer", "eng5", "make it taller").stderr).toContain("--card <ID>");
    expect(backs()).toEqual([]);
  });
  it("an earlier done there doesn't name the card of a later one", () => {
    inbox("eng5", [{ kind: "done", branch: "odd-name", text: "T9 landed" }, { kind: "done", branch: "odd-name", text: "the next one landed" }]);
    expect(reply("--why", "designer", "eng5", "make it taller").stderr).toContain("--card <ID>");
    expect(backs()).toEqual([]);
  });
  it("a done from before the branch's newer brief doesn't name its card, one for the same card does", () => {
    const opened = (task: string) => write(state + "/sessions.json", { members: [], last: { eng5: { branch: "odd-name", task, at: Date.parse("2026-12-20T10:00:00Z") } } });
    inbox("eng5", [{ kind: "done", branch: "odd-name", at: "2026-12-19T10:00:00Z", text: "T16, T19 landed" }]);
    opened("private/tasks/T14-next.md");
    expect(reply("--why", "designer", "--branch", "odd-name", "eng5", "T16: make it taller").stderr).toContain("(T14), but the text starts with T16");
    reply("--why", "designer", "eng5", "make it taller");
    opened("private/tasks/T19-x.md");
    reply("--why", "designer", "--branch", "odd-name", "eng5", "T16: make it taller");
    // reopened on the same brief after the card after it: the brief's card is done, the later done names the work
    inbox("eng5", [{ kind: "done", branch: "odd-name", at: "2026-12-18T10:00:00Z", text: "T19 landed" }, { kind: "done", branch: "odd-name", at: "2026-12-19T10:00:00Z", text: "T18 landed" }]);
    reply("--why", "designer", "eng5", "make it taller");
    expect(backs().map(e => e.code)).toEqual(["T14", "T16", "T18"]);
  });
  it("--card names it, with or without --branch", () => {
    inbox("eng5", [T4_ELSEWHERE]);
    reply("--why", "designer", "--card", "T9", "--branch", "odd-name", "eng5", "make it taller");
    reply("--why", "designer", "--card", "T9", "eng5", "T9: make it taller");
    expect(backs().map(e => [e.code, e.branch])).toEqual([["T9", "odd-name"], ["T9", "odd-name"]]);
    expect(sentTo("eng5").map(l => [l.cards, l.branch])).toEqual([[["T9"], "odd-name"], [["T9"], "odd-name"]]);
  });
  it("--card is refused when the branch's name, its done or the text says another card, or it isn't a card", () => {
    write(state + "/sessions.json", { members: [], last: { eng5: { branch: "odd-name", task: "-" }, eng1: { branch: "feature/t5-x", task: "-" } } });
    inbox("eng5", [{ kind: "done", branch: "odd-name", text: "T9 landed" }]);
    for (const [args, says] of [
      [["--card", "T4", "eng5", "make it taller"], "T9"], [["--card", "T4", "eng1", "make it taller"], "T5"],
      [["--card", "T9", "eng5", "T4: make it taller"], "T4"], [["--card", "T4", "T5", "make it taller"], "T5"],
      [["--card", "eng5", "make it taller"], "--card <ID>"], [["--card", "D12", "eng5", "make it taller"], "--card <ID>"],
    ] as [string[], string][]) {
      const r = reply("--why", "designer", ...args);
      expect([args, r.status, r.stderr]).toEqual([args, 2, expect.stringContaining(says)]);
    }
    expect([sentTo("eng5"), sentTo("eng1"), backs()]).toEqual([[], [], []]);
  });
  it("a card in the member's place is refused when the branch's done says another", () => {
    write(state + "/sessions.json", { members: [], last: { eng5: { branch: "odd-name", task: "tasks/T6-x.md" } } });
    inbox("eng5", [{ kind: "done", branch: "odd-name", text: "T7 landed" }]);
    const r = reply("--why", "designer", "T6", "make it taller");
    expect([r.status, r.stderr]).toEqual([2, expect.stringMatching(/you named T6, but odd-name is T7's.*Nothing recorded/)]);
    expect([sentTo("eng5"), backs()]).toEqual([[], []]);
    // with no done there, the brief it was opened on names the card
    inbox("eng5", []);
    reply("--why", "designer", "eng5", "make it taller");
    expect(backs().map(e => [e.code, e.branch])).toEqual([["T6", "odd-name"]]);
  });
  it("a member with no done at all is sent back on the branch it is on", () => {
    write(state + "/sessions.json", { members: [], last: { eng1: { branch: "feature/t5-x", task: "-" } } });
    reply("--why", "designer", "eng1", "make it taller");
    expect(backs().map(e => [e.code, e.branch])).toEqual([["T5", "feature/t5-x"]]);
  });
});

describe("2: a send-back whose text leads with several cards needs each one's go", () => {
  const go = (...ids: string[]) => write(data("decided.md"), "# Decided\n\n## Review\n\n" + ids.map(id => `- ${id} · 2026-12-23 · ${id}: send back? — Send it back: taller`).join("\n") + "\n");
  beforeEach(() => write(state + "/sessions.json", { members: [], last: { eng2: { branch: "fix/t6-t7", task: "-" } } }));
  it("a card of another branch beside this one's is refused, whichever comes first", () => {
    for (const text of ["T7, T8: make them taller", "T7 and T8: make them taller", "T8, T7: make them taller"]) {
      const r = reply("--why", "designer", "--branch", "fix/t6-t7", "eng2", text);
      expect([text, r.status, r.stderr]).toEqual([text, 2, expect.stringMatching(/T8.*Nothing recorded/)]);
    }
    expect([sentTo("eng2"), backs()]).toEqual([[], []]);
  });
  it("every way of listing them is read", () => {
    for (const t of ["T6, T7, and T8: x", "T6, T7 and T8: x", "T6, T7, & T8 x", "T6 · T7 / T8: x", "T6; T7; T8: x", "T6; T7, T8: x", "T6; T7 and T8: x", "T6; T7 (and T8): x", "T6; T7 · T8: x", "T6; T7/T8: x", "T6, T7; and T8: x", "T6; T7, T8 still look fine: x", "T6; T7; T8 round 2: x", "T6, T7 (and T8): x", "T6 (and T7), T8: x", "T6 (and T7); T8: x", "T6 (& T7) and T8: x", "T6 (and T7), and T8: x", "T6 (and T7) · T8: x", "T6 (and T7) (and T8): x"]) expect([t, leadCards(t)]).toEqual([t, ["T6", "T7", "T8"]]);
    for (const t of ["T6: x, and T7 too", "T6 (T7's follow-up): x", "T6. T7 still looks fine", "T6 round 2; T7: x", "T6 (round 2), T7: x"]) expect([t, leadCards(t)]).toEqual([t, ["T6"]]);
    // a semicolon joins whatever follows the card, so none is left unchecked
    for (const t of ["T6; T7 still looks fine", "T6; T7 round 2: x", "T6; T7 (round 2): x", "T6; T7 fixes: x", "T6; T7 - x", "T6; T7. Fix both", "T6; T7\n- x", "T6; and T7: x"]) expect([t, leadCards(t)]).toEqual([t, ["T6", "T7"]]);
  });
  it("where the designer approves send-backs, one card's go doesn't cover the other", () => {
    config({ reviewApproval: true });
    go("D-T6sb1");
    const send = () => reply("--why", "review", "--class", "requirement", "eng2", "T6, T7: make them taller");
    expect([send().status, send().stderr]).toEqual([2, expect.stringMatching(/T7: the designer hasn't approved/)]);
    expect([sentTo("eng2"), backs()]).toEqual([[], []]);
    go("D-T6sb1", "D-T7sb1");
    send();
    expect(backs().map(e => [e.code, e.approval])).toEqual([["T6", "D-T6sb1"], ["T7", "D-T7sb1"]]);
    expect(sentTo("eng2").map(l => l.cards)).toEqual([["T6", "T7"]]);
    // each go covers one send-back
    expect(send().stderr).toContain("was used by an earlier send-back");
  });
  it("only the notes of the cards it goes to are gathered and marked sent", () => {
    const note = (id: string) => write(data(`card-chats/${id}.jsonl`), JSON.stringify({ at: "2026-12-05T14:01:00.000Z", from: "note", text: `${id}'s note`, status: "held", member: "eng2" }) + "\n");
    const held = () => ["T6", "T7"].map(id => jsonl(`card-chats/${id}.jsonl`)[0].status === "held");
    note("T6"); note("T7");
    reply("--why", "designer", "--branch", "fix/t6-t7", "eng2", "T7: make it taller");
    expect([sentTo("eng2").length, sentTo("eng2")[0].text, held()]).toEqual([1, expect.stringContaining("T7's note"), [true, false]]);
    expect(sentTo("eng2")[0].text).not.toContain("T6's note");
    note("T7");
    reply("--why", "designer", "--branch", "fix/t6-t7", "eng2", "T6, T7: make them taller");
    expect([sentTo("eng2")[1].text, held()]).toEqual([expect.stringMatching(/T6's note[^]*T7's note/), [false, false]]);
  });
  it("a send-back whose approvals can't be logged as used is refused, with nothing delivered", () => {
    config({ reviewApproval: true });
    go("D-T6sb1", "D-T7sb1");
    write(data("card-chats/T6.jsonl"), JSON.stringify({ at: "2026-12-05T14:01:00.000Z", from: "note", text: "thicker", status: "held", member: "eng2" }) + "\n");
    const log = data("metrics/events.jsonl"), pm = data("pm-log.json"), read = () => { try { return fs.readFileSync(pm, "utf8"); } catch { return ""; } }, before = read();
    const send = () => reply("--why", "review", "--class", "requirement", "eng2", "T6, T7: make them taller");
    fs.rmSync(log, { force: true }); fs.mkdirSync(log, { recursive: true });
    try {
      const r = send();
      expect([r.status, r.stderr]).toEqual([1, expect.stringMatching(/can't be logged.*wasn't sent.*Nothing recorded/)]);
      expect([sentTo("eng2"), jsonl("card-chats/T6.jsonl")[0].status, read()]).toEqual([[], "held", before]);
    } finally { fs.rmdirSync(log); }
    // neither go was used up: the same send-back goes once the log can be written
    send();
    expect([backs().map(e => e.approval), sentTo("eng2").length]).toEqual([["D-T6sb1", "D-T7sb1"], 1]);
  });
});

/** T7's worktree, its branch one page commit ahead of main and a picture in its own copy of the tasks folder. */
function sevens() {
  const tree = repo + "-t7", at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s));
  fs.rmSync(tree, { recursive: true, force: true });
  git("init", "-q", "-b", "main"); git("commit", "-q", "--allow-empty", "-m", "x"); git("worktree", "add", "-q", tree, "-b", "t7-the-thing");
  write(`${tree}/board/src/Card.tsx`, "x");
  execFileSync("git", ["-C", tree, "add", "-A"]);
  execFileSync("git", ["-C", tree, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "T7: the card"], { env: { ...process.env, GIT_AUTHOR_DATE: at(100).toISOString(), GIT_COMMITTER_DATE: at(100).toISOString() } });
  write(data("tasks/T7-the-thing.md"), "# T7: the thing\n");
  write(data("tasks/reports/T7.md"), "# T7\n\n## Self-review\nAll three yes.\n");
  return {
    tree,
    shot: (file: string, s = 50) => { write(file, "x"); fs.utimesSync(file, at(s), at(s)); },
    done: () => { const r = spawnSync("node", [CORE + "/self-review.mjs", "done", "t7-the-thing", "T7 landed", tree], { env: env(), encoding: "utf8", cwd: tree }); return [r.status, r.stderr]; },
  };
}

describe("3: the stale-picture check stays inside the member's copy", () => {
  it("the member's own folder is read", () => {
    const { tree, shot, done } = sevens();
    shot(`${tree}/.ringmaster/tasks/reports/T7/card-after.png`);
    expect(done()).toEqual([1, expect.stringContaining("Retake: card-after.png.")]);
  });
  it.each([".ringmaster", ".ringmaster/tasks", ".ringmaster/tasks/reports", ".ringmaster/tasks/reports/T7"])("a link at %s isn't followed", (link) => {
    const { tree, shot, done } = sevens();
    const outside = state + "/outside", rest = ".ringmaster/tasks/reports/T7".slice(link.length);
    shot(`${outside}${rest}/private-name.png`);
    fs.rmSync(`${tree}/${link}`, { recursive: true, force: true });
    write(`${tree}/${link}/x`, ""); fs.rmSync(`${tree}/${link}`, { recursive: true });
    fs.symlinkSync(outside, `${tree}/${link}`);
    expect(done()).toEqual([0, ""]);
  });
  describe("nor are its brief and report", () => {
    const none = expect.stringContaining("done refused: T7 has no report at ");
    const review = "# T7\n\n## Self-review\nAll three yes.\n";
    it("a report that is a link, or under a linked folder, isn't the card's", () => {
      const { tree, done } = sevens(), outside = state + "/outside";
      write(`${outside}/T7.md`, review);
      for (const [link, to] of [[data("tasks/reports/T7.md"), `${outside}/T7.md`], [`${tree}/.ringmaster/tasks/reports/T7.md`, `${outside}/T7.md`], [`${tree}/.ringmaster/tasks/reports`, outside]]) {
        fs.rmSync(data("tasks/reports/T7.md"), { force: true }); fs.rmSync(`${tree}/.ringmaster`, { recursive: true, force: true });
        write(link + "/x", ""); fs.rmSync(link, { recursive: true });
        fs.symlinkSync(to, link);
        expect([link, ...done()]).toEqual([link, 1, none]);
        expect(done()[1]).toContain("is reached through a link");
      }
      // the member's own file is read
      fs.rmSync(`${tree}/.ringmaster`, { recursive: true, force: true });
      write(`${tree}/.ringmaster/tasks/reports/T7.md`, review);
      expect(done()).toEqual([0, ""]);
    });
    it("a brief that is a link isn't the card's, a tasks folder that is one still is", () => {
      sevens();
      const outside = state + "/outside", tasks = state + "/linked-tasks";
      write(`${outside}/T8-other.md`, "# T8\n"); fs.symlinkSync(`${outside}/T8-other.md`, data("tasks/T8-other.md"));
      fs.symlinkSync(data("tasks"), tasks);
      expect([briefFile("T8", data("tasks")), briefFile("T7", data("tasks")), briefFile("T7", tasks)]).toEqual([null, data("tasks/T7-the-thing.md"), tasks + "/T7-the-thing.md"]);
    });
  });
  it("a worktree reached through a link is still read", () => {
    const { tree, shot } = sevens();
    shot(`${tree}/.ringmaster/tasks/reports/T7/card-after.png`);
    fs.symlinkSync(tree, state + "-link");
    try {
      const r = spawnSync("node", [CORE + "/self-review.mjs", "done", "t7-the-thing", "T7 landed", state + "-link"], { env: env(), encoding: "utf8", cwd: tree });
      expect(r.stderr).toContain("Retake: card-after.png.");
    } finally { fs.rmSync(state + "-link"); }
  });
});

describe("4: captures that can't be checked against the branch's history are refused, with the reason", () => {
  it("no main, or a branch git can't read", () => {
    const { tree, shot, done } = sevens();
    shot(data("tasks/reports/T7/card-after.png"), 150);
    expect(done()).toEqual([0, ""]);
    git("branch", "-m", "main", "trunk");
    expect(done()).toEqual([1, expect.stringMatching(/done refused: T7's captures can't be checked.*main isn't a commit.*Nothing was written/)]);
    git("branch", "-m", "trunk", "main");
    execFileSync("git", ["-C", tree, "symbolic-ref", "HEAD", "refs/heads/gone"]);
    expect(done()).toEqual([1, expect.stringMatching(/done refused: T7's captures can't be checked.*git log: /)]);
  });
  it("a captures folder that can't be opened", () => {
    const { shot, done } = sevens(), folder = data("tasks/reports/T7");
    shot(folder + "/card-after.png", 150);
    fs.chmodSync(folder, 0);
    try { expect(done()).toEqual([1, expect.stringMatching(/done refused: T7's captures can't be checked.*EACCES/)]); } finally { fs.chmodSync(folder, 0o755); }
  });
  it("with no captures there is nothing to check", () => {
    const { shot, done } = sevens();
    git("branch", "-m", "main", "trunk");
    expect(done()).toEqual([0, ""]);
    shot(data("tasks/reports/T7/card-before.png"));
    expect(done()).toEqual([0, ""]);
  });
});

describe("5: the pipe rule's gaps", () => {
  it("--help exempts a pipe only where the command reads it as its own help", () => {
    for (const c of ["ringmaster say T1 use --help for it", "ringmaster reply eng2 --help", "ringmaster merge feature/x D1 --help", "ringmaster release ready v1 --help", "ringmaster withdraw D1 -h", "ringmaster watchdog --help", "ringmaster sync --help", "ringmaster status '{}' --help"])
      expect([c, gatePipedToTail(`${c} | tail -3`)]).toEqual([c, "tail"]);
    for (const c of ["ringmaster ask --help", "ringmaster ask -h", "ringmaster ask --help 2>&1", "ringmaster looks add --help", "ringmaster merge --help", "ringmaster next add 'x' --help", "ringmaster done --fix x -h", "ringmaster feedback bug 'x' --help", "node core/reply.mjs --help", "ringmaster ask \"--help\""])
      expect([c, gatePipedToTail(`${c} | head -20`)]).toEqual([c, ""]);
  });
  it("stats rounds and watchdog change things, their dry runs don't", () => {
    for (const c of ["ringmaster stats rounds", "ringmaster stats replies", "ringmaster stats snap T1", 'ringmaster stats rounds "\\--dry"', "ringmaster watchdog", "ringmaster watchdog --project /x", "node core/watchdog.mjs"]) {
      const f = fixInPlace(`${c} 2>&1 | tail -3`);
      expect([c, f.command]).toEqual([c, `${c} 2>&1`]);
      expect(f.deny).toMatch(/Don't pipe ringmaster (stats rounds|stats replies|stats snap|watchdog) into tail/);
    }
    for (const c of ["ringmaster stats rounds --dry", "ringmaster watchdog --dry", "ringmaster watchdog --dry --project /x", "ringmaster stats fast"]) expect([c, fixInPlace(`${c} | tail -3`)]).toEqual([c, {}]);
  });
  it.each([
    `"ringmaster" merge feature/x D1`, `'ringmaster' "merge" feature/x D1`, `ringmaster "next" 'take' T1`, `"$HOME/.local/bin/ringmaster" merge feature/x D1`, `"/a b/ringmaster" merge feature/x D1`, `ring"master" say T1 x`, `ring""master m''erge feature/x D1`, `\\ringmaster say T1 x`,
    `node "core/reply.mjs" eng2 x`, `"node" 'core/ask.mjs' '{}'`, `timeout 60 "ringmaster" say T1 x`, `"ringmaster" watchdog`,
    "ring$'m'aster merge feature/x D1", 'ring$"master" merge feature/x D1', "$'ringmaster' $'merge' feature/x D1",
    "ring\\\nmaster merge feature/x D1", "ringmaster mer\\\nge feature/x D1", '"ring\\\nmaster" merge feature/x D1', "ringmaster \\\n  merge feature/x D1",
  ])("a quoted command word is read as the shell reads it: %s", (c) => {
    for (const into of ["tail -3", `"tail" -3`, "'grep' x"]) {
      const f = fixInPlace(`${c} | ${into}`);
      expect([into, f.deny]).toEqual([into, expect.stringContaining("Don't pipe ringmaster")]);
      expect(f.command).toBe(c);
      expect(fixInPlace(c)).toEqual({});
    }
    expect(gatePipedToTail(`x=$(${c} | tail -3)`)).toBe("tail");
  });
  it("quoted text that only mentions a command is still text", () => {
    for (const c of [`git log --grep "ringmaster merge x"`, `echo "ringmaster say T1 x"`, `rg "ringmaster" core`, `cat "core/merge.mjs"`, `ringmaster "status"`, `ringmaster next "list"`, `ringmaster show "add"`, `git commit -m "ringmaster ask"`]) expect([c, fixInPlace(`${c} | tail -3`)]).toEqual([c, {}]);
  });
});

describe("5: the chained rule reads a command the way the pipe rule does", () => {
  it.each([
    ['"ringmaster" merge feature/x D1; ls', "merge"], ["'ringmaster' \"withdraw\" D1 stale && ls", "withdraw"], ['ring"master" ask x; ls', "ask"], ['node "core/merge.mjs" feature/x D1 || echo no', "merge"],
    ["ringmaster withdraw D1 use -h for it; ls", "withdraw"], ["ringmaster merge feature/x D1 --help; ls", "merge"], ["ringmaster ask --help | cat & ringmaster merge feature/x D1; ls", "merge"],
  ])("refused: %s", (c, word) => {
    expect(chainedGate(c)).toBe(word);
    expect(fixInPlace(c).deny).toContain(`ringmaster ${word}`);
    expect(fixInPlace(`bash -c '${c.replace(/'/g, "")}'`).deny).toContain(`ringmaster ${word}`);
  });
  it("its own help, and text that only mentions a command, may be chained", () => {
    for (const c of ["ringmaster merge --help; echo", "ringmaster ask -h 2>&1; ls", 'ringmaster ask "--help"; ls', "(ringmaster withdraw --help); ls", 'git commit -m "ringmaster merge x; y"; ls', "echo 'ringmaster ask x' && ls", 'rg "ringmaster" core; ls', 'cat "core/merge.mjs"; ls']) expect([c, chainedGate(c), fixInPlace(c)]).toEqual([c, "", {}]);
  });
});

describe("6: a send-back's picture allowance is its own card's", () => {
  const event = (code: string, at = "") => ({ kind: "back", branch: "fix/t6-t7", code, member: "eng4", ...(at ? { at } : {}) });
  const line = (text: string, more = {}) => ({ kind: "answer", branch: "fix/t6-t7", back: true, text, ...more });
  const put = (events: object[], lines: object[]) => { write(data("metrics/events.jsonl"), events.map(e => JSON.stringify(e)).join("\n") + "\n"); inbox("eng4", lines); };
  const limits = () => ["T6", "T7"].map(c => captureLimit(c, data("")).limit);
  it("another card's send-back on a shared branch doesn't supply it", () => {
    put([event("T6"), event("T7")], [line("Fix the ring", { cards: ["T6"] }), line("Captures: 20", { cards: ["T7"] })]);
    expect(limits()).toEqual([8, 20]);
    put([event("T7"), event("T6")], [line("Captures: 20", { cards: ["T7"] }), line("Fix the ring", { cards: ["T6"] })]);
    expect(limits()).toEqual([8, 20]);
  });
  it("lines recorded before the card was on them are matched to their own event, in order", () => {
    put([event("T6"), event("T7")], [line("Captures: 4"), line("Captures: 20")]);
    expect(limits()).toEqual([4, 20]);
    put([event("T7"), event("T6"), event("T7")], [line("Captures: 20"), line("Captures: 4"), line("Fix the ring", { cards: ["T7"] })]);
    expect([limits(), captureLimit("T7", data("")).publishLimit]).toEqual([[4, 8], 52]);
  });
  it("one send-back for both cards gives both its allowance, and reply records whose it is", () => {
    write(state + "/sessions.json", { members: [], last: { eng4: { branch: "fix/t6-t7", task: "-" } } });
    reply("--why", "pictures", "eng4", "T6: fix the ring");
    reply("--why", "pictures", "eng4", "T7: Retake 12 frames");
    expect(limits()).toEqual([8, 12]);
    reply("--why", "pictures", "eng4", "T6, T7: Retake 16 frames");
    expect([limits(), ["T6", "T7"].map(c => captureLimit(c, data("")).round)]).toEqual([[16, 16], [3, 3]]);
  });
  it("negative wording grants nothing", () => {
    for (const t of ["Avoid retaking 48 frames", "avoid a retake of 48 frames", "Please avoid re-shooting the 20 pictures", "Stop retaking all 24 frames", "Skip retaking the 30 captures", "Try to avoid retaking 48 frames", "Refrain from redoing 12 pictures", "Fix the crop instead of retaking 20 frames", "Crop them rather than retake 20 frames", "I want to avoid retaking 48 frames", "Rather than redoing a.png, b.png and c.png, crop them"]) expect([t, namedPictures(t)]).toEqual([t, 0]);
    for (const t of ["Avoid the old crop. Retake 12 frames", "Don't skip retaking the 12 frames", "Avoid retaking the 40 frames of the card but retake 12 pictures of the menu", "Never skip retaking 12 frames", "Remember not to skip retaking 12 frames", "To avoid overlap retake 12 frames.", "Fix the seam to avoid flicker and retake 12 frames", "Stop guessing and retake 12 frames", "Skip nothing and retake 12 frames", "You cannot skip retaking 12 frames", "Instead of cropping retake 12 frames", "Rather than retaking all 30, retake the 12 frames", "Rather than retaking all 30, then retake the 12 frames", "Instead of retaking all 30, please just retake the 12 frames", "Avoid retaking all 30 frames, just redo 12 frames"]) expect([t, namedPictures(t)]).toEqual([t, 12]);
  });
});
