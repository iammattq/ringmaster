#!/usr/bin/env node
// The PM's answer to a member's question or blocker: appends {at, kind: "answer", text} to <data>/inbox/<member>.jsonl,
// which marks what the member asked before it as answered (the Stop guard and the board stop counting it).
//
//   ringmaster reply <member> "<answer>"
//   ringmaster reply --back <member> "<what to fix>"   send finished work back (review fixes, "main moved, rebase"): the
//                                                     line carries `back: true`, and the board's card reads Building
//                                                     again until the member's next done (T72, core/board/progress.mjs)
//
// It only records. A working member's own hook (core/member-notes.mjs) shows the line in its session on its next tool call
// (T65); an idle one runs no hook until it's woken, so its mailbox (mailbox/, a mod `ringmaster team` loads into every
// member's session, T101) puts the line in as its next prompt within a few seconds. Only for an idle member with no live
// mailbox (a session started before it) does the PM send it with SendMessage too; this script says which.
//
// A pool member that has finished has exited its Claude (T103: its slot window reads free). A --back reply to one
// resumes, in its slot, the conversation recorded for the card's branch (--branch <branch>, else the branch of its latest
// done), with the reply as its prompt (RESUME=<that id> ringmaster team <name> <branch> <brief>, PROMPT=…): no
// SendMessage needed, and its hook doesn't show the line a second time. With no conversation recorded for that branch
// (it has taken other tasks since, past the last 20, or the done names no branch) it refuses, the line recorded.
//
//   ringmaster reply --back [--branch <branch>] [--why <why>] <member> "<what to fix>"
//
// --why (T376) says why the work goes round again: review (a review finding, the default), conflict (main moved),
// pictures (captures to redo), designer (the designer's Needs work) or checks (tests red). It goes on the back event.
//
// An agy member (T235, core/agy-member.mjs) runs one headless turn at a time and has no mailbox, so any reply to one
// whose run has ended resumes its recorded conversation the same way (AGENT=agy, on the model it ran): a send-back on
// the card's branch, a plain answer on the branch it was last on.
//
// A send-back goes on the metrics events log (T179, core/metrics-events.mjs) as {kind: "back", code, member, branch, why}: the
// card's branch (--branch, else its latest done's) and its first code (else the done line's leading one). A plain reply
// logs nothing; the harness's rebase notices log their own, why conflict (core/notices.mjs, T376).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DATA, INBOX, NAME, PROJECT, STATE, TEAM, needProject, projectPaths, rel } from "./paths.mjs";
import { replyAsk } from "./asker.mjs";
import { isIdle } from "./notices.mjs";
import { entries, lastAll, liveSessions, recordedFor } from "./sessions.mjs";
import { slotClaude } from "./slots.mjs";
import { readJson, writeJson } from "./queue-lib.mjs";
import { logPm } from "./pm-log.mjs";
import { BACK_WHY, append } from "./metrics-events.mjs";
import { branchCodes } from "./board/origins.mjs";
import { leadingCodes } from "./board/progress.mjs";

needProject();
const argv = process.argv.slice(2);
// --why (T376): why the work goes round again, on the back event; review when not given
const wi = argv.indexOf("--why");
const whyArg = wi >= 0 ? argv[wi + 1] : undefined;
if (wi >= 0 && !BACK_WHY.includes(whyArg ?? "")) { console.error(`ringmaster reply: --why is one of ${BACK_WHY.join(", ")}${whyArg ? `, not "${whyArg}"` : ""}`); process.exit(2); }
const args = wi >= 0 ? argv.filter((_, i) => i !== wi && i !== wi + 1) : argv;
const back = args.includes("--back");
if (wi >= 0 && !back) { console.error("ringmaster reply: --why goes with --back (why the work is sent back)"); process.exit(2); }
const bi = args.indexOf("--branch");
const brArg = bi >= 0 ? args[bi + 1] : "";
const [who, ...words] = args.filter((a, i) => a !== "--back" && (bi < 0 || (i !== bi && i !== bi + 1)));
// --branch names the card: a send-back's, or an agy member's open question's (T235)
if (bi >= 0 && (!brArg || (!back && lastAll()[who]?.agent !== "agy"))) { console.error('usage: ringmaster reply --back [--branch <branch>] <member> "<what to fix>"  (or, to an agy member, ringmaster reply [--branch <branch>] <member> "<answer>")'); process.exit(2); }
const text = words.join(" ").trim();
if (!who || !text) { console.error('usage: ringmaster reply [--back] <member> "<answer>"'); process.exit(2); }
// the asker's one-line ask (T339): `ringmaster reply asker [Qn] "<answer>"` answers it; the asker resumes its thread with it
if (who === "asker") {
  const [first, ...rest] = words, id = /^Q\d+$/.test(first ?? "") && rest.join(" ").trim() ? first : "";
  const answer = id ? rest.join(" ").trim() : text;
  const why = replyAsk(projectPaths(PROJECT), answer, id);
  if (why) { console.error(`ringmaster reply asker: ${why}`); process.exit(1); }
  console.log(`Recorded: the asker resumes its thread with your answer${id ? ` (${id})` : ""}; it answers the designer on the board.`);
  process.exit(0);
}
if (!/^[A-Za-z0-9][\w.-]*$/.test(who)) { console.error(`ringmaster reply: "${who}" is not a member's name`); process.exit(2); }
// Fail loudly if Ringmaster's state dir isn't readable/writable (e.g. inside an OS sandbox):
// otherwise entries() and lastAll() silently return []/{}, skipping slot/agy resume while exiting 0.
try {
  fs.mkdirSync(STATE, { recursive: true });
  fs.accessSync(STATE, fs.constants.R_OK | fs.constants.W_OK);
} catch (err) {
  console.error(`ringmaster reply: cannot access Ringmaster state (${STATE}): ${err?.code || err?.message} — re-run outside the sandbox so ${who} can be woken/resumed.`);
  process.exit(1);
}
const file = `${INBOX}/${who}.jsonl`;
const lines = (() => { try { return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } })();
// a harness notice (a rebase notice) answers nothing the member asked
const open = lines.findLast(l => ["question", "blocked", "answer"].includes(l.kind) && !l.notice);
fs.mkdirSync(INBOX, { recursive: true });
fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), kind: "answer", text, ...(back ? { back: true } : {}) }) + "\n");
// a send-back goes on the PM's log (T137): to whom, and the first words of why
if (back) logPm(`Sent ${who}'s work back: ${text.split("\n")[0]}`, "back");
// the card's branch: named, else its latest done's
const lastDone = lines.findLast(l => l.kind === "done");
const branch = brArg || lastDone?.branch;
if (back) append(DATA, { kind: "back", code: branchCodes(branch)[0] ?? leadingCodes(lastDone?.text)[0] ?? null, member: who, branch: branch ?? null, why: whyArg ?? "review" });
if (back && !whyArg) console.log(`No --why given, so it's logged as review (--why ${BACK_WHY.join("|")}).`);
// a slot member with no Claude running: the send-back resumes its conversation in the slot
// (one opened before slots, or with no recorded conversation, is left to the PM as before)
const slotted = entries().some(e => e.name === who && e.slot);
const running = () => slotClaude(who) || liveSessions().some(s => path.resolve(s.cwd) === path.resolve(`${TEAM}/${who}`));
// an agy member between runs (T235): it has no mailbox, so a plain answer resumes it, but only while it has a question
// or blocker open on that branch (--branch, else the one it was last on): asked after its latest done, unanswered
// until now. A reply to a done or merged card is only recorded.
const last = lastAll()[who];
const agyOn = brArg || last?.branch;
const asked = open && open.kind !== "answer" && lines.indexOf(open) > lines.lastIndexOf(lastDone) ? open : null;
const agyAnswer = !back && last?.agent === "agy" && !!asked && (asked.branch ?? last.branch) === agyOn;
if ((back || agyAnswer) && slotted && !running()) {
  const rec = agyAnswer ? recordedFor(who, agyOn) : branch ? recordedFor(who, branch) : null;
  if (!rec?.session) {
    if (agyAnswer) { console.error(`Recorded in ${rel(file)}, but not resumed: no conversation of ${who}'s is recorded for ${agyOn}.`); process.exit(1); }
    console.error(`Recorded in ${rel(file)}, but not resumed: ${branch ? `no conversation of ${who}'s is recorded for ${branch}` : `${who}'s latest done names no branch`}. ${branch ? "" : "Name it with --branch <branch>, or "}RESUME=<session id> ringmaster team ${who} ${branch ?? "<branch>"} - resumes one by hand (claude --resume in its worktree lists them).`);
    process.exit(1);
  }
  const on = agyAnswer ? agyOn : branch;
  const prompt = agyAnswer
    ? `The PM answers (ringmaster reply):\n\n${text}\n\nCarry on with your task on ${on}: check git status first, and report done when finished (or report.sh question / blocked again).`
    : `The PM sends your work back (ringmaster reply --back):\n\n${text}\n\nAct on it in this same task, on ${on}: check git status first, then fix, commit, and report done again when finished.`;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const agent = rec.agent === "agy" ? { AGENT: "agy", ...(rec.model ? { MODEL: rec.model } : {}) } : {};
  const r = spawnSync("bash", [`${here}/team.sh`, who, on, rec.task || "-"], { env: { ...process.env, RESUME: rec.session, PROMPT: prompt, ...agent }, encoding: "utf8" });
  if (r.status !== 0) { console.error(`Recorded in ${rel(file)}, but resuming ${who} failed:\n${(r.stderr || r.stdout).trim()}`); process.exit(1); }
  // the prompt carries it: its hook mustn't show the same line again in the resumed conversation
  writeJson(`${STATE}/member-notes/${who}.json`, { session: rec.session, n: fs.readFileSync(file, "utf8").split("\n").filter(Boolean).length });
  console.log(agyAnswer
    ? `Recorded in ${rel(file)}: ${who} runs on agy and its run had ended, so its conversation on ${on} resumes in its slot with this as its prompt; no SendMessage (it has none).`
    : `Recorded in ${rel(file)}: sent back. ${who} had exited, so its conversation for ${branch} resumes in its slot window with this as its prompt; no SendMessage needed. Its card reads Building until its next done.`);
  process.exit(0);
}
const note = back ? `sent back: its card reads Building until its next done` : open && open.kind !== "answer" ? `answers its ${open.kind === "blocked" ? "blocker" : "question"} "${open.text}"` : `(${who} had nothing open; recorded anyway)`;
// a working member's hook (core/member-notes.mjs, T65) shows it on its next tool call; an idle one's mailbox (T101) puts
// it in as its next prompt, when its session has one: the mod's heartbeat (STATE/mailbox/<name>.json, every few seconds)
// is under a minute old. A member started before the mailbox has none, so the PM still sends it by hand.
// an agy member with no run going and nothing open on that branch: recorded only (it has no mailbox; nothing wakes it)
if (!back && last?.agent === "agy" && !running()) {
  console.log(`Recorded in ${rel(file)}, not resumed: ${who} runs on agy and has no question or blocker open on ${agyOn ?? "its branch"} (its card is done, or it asked elsewhere: --branch names the card). To send finished work back, ringmaster reply --back ${who} "<what to fix>".`);
  process.exit(0);
}
const mailboxLive = (() => { const at = Date.parse(readJson(`${STATE}/mailbox/${who}.json`, {})?.at ?? ""); return Date.now() - at < 60_000; })();
console.log(!isIdle(who)
  ? `Recorded in ${rel(file)}: ${note}. ${who} is working: its hook shows it on its next tool call, no SendMessage needed.`
  : mailboxLive
    ? `Recorded in ${rel(file)}: ${note}. ${who} is idle: its mailbox puts it in as its next prompt within seconds, no SendMessage needed.`
    : `Recorded in ${rel(file)}: ${note}. ${who} is idle, so send it with SendMessage too (to ${NAME}-${who}): its session has no mailbox (started before it), and no hook runs until it's woken.`);
