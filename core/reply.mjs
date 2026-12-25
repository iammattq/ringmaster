#!/usr/bin/env node
// The PM's answer to a member's question or blocker: appends {at, kind: "answer", text} to <data>/inbox/<member>.jsonl,
// which marks what the member asked before it as answered (the Stop guard and the board stop counting it).
//
//   ringmaster reply <member> "<answer>"
//   ringmaster reply --end <member> "<why>"   stop on this branch without resuming
//   ringmaster reply --ack <member>           close the ask without a message
//   ringmaster reply --back --why <why> <member> "<what to fix>"   send finished work back (review fixes, "main moved, rebase"): the
//                                                     line carries `back: true`, and the board's card reads Building
//                                                     again until the member's next done (T72, core/board/progress.mjs)
//
// It only records. A working member's own hook (core/member-notes.mjs) shows the line in its session on its next tool call
// (T65); an idle one runs no hook until it's woken, so its mailbox (mailbox/, a mod `ringmaster team` loads into every
// member's session, T101) puts the line in as its next prompt within a few seconds. Only for an idle member with no live
// mailbox (a session started before it) does the PM send it with SendMessage too; this script says which. The line
// says it as well (T965): `by`, "hook" or "mailbox", is what shows it to a running member. On it the PM's tool check
// (core/tool-guard.mjs) refuses a second copy by SendMessage. With no `by`, nothing running shows it by itself.
//
// A pool member that has finished has exited its Claude (T103: its slot window reads free). A --back reply to one
// resumes, in its slot, the conversation recorded for the card's branch (--branch <branch>, else the branch of its latest
// done), with the reply as its prompt (RESUME=<that id> ringmaster team <name> <branch> <brief>, PROMPT=…): no
// SendMessage needed, and its hook doesn't show the line a second time. With no conversation recorded for that branch
// (it has taken other tasks since, past the last 20, or the done names no branch) it refuses, the line recorded.
//
//   ringmaster reply --back --why <why> [--branch <branch>] [--card <ID>] <member> "<what to fix>"  a card's code (T5) stands for the member working it (T887)
//
// A send-back reaches the member on its card (T463, core/back-branch.mjs): the card is --branch, else the first card code
// the text leads with ("T450 round 2: …"; a D, F or Q code isn't a card). A member on another branch (sessions.json last)
// is refused, nothing recorded, its remedy by whether its Claude runs:
//   exited:  "<member> is on <branch> (<card>), not <card's branch>: name the member that holds <card's branch>, or
//            --branch <card's branch> to resume it there"
//   running: "<member> is on <branch> (<card>), not <card's branch>: name the member that holds <card's branch>, or send
//            it back once <member> has reported done (then --branch <card's branch> resumes it there)"
// (a branch with no code reads "is on <branch>"; its card is the one the latest done on it names, or its brief, else --card <ID>, T907:
// with neither the send-back is refused, and so is a --card another branch holds, T922). With --branch, only a member whose
// Claude still runs on another branch is refused ("<member> is working on <branch> now, not …"). On the card, the line
// carries the member's branch and the gate and back event the named card's code. No card named: as before.
//
// --why (T376) says why the work goes round again: review (a review finding), conflict (main moved), pictures (captures
// to redo), designer (the designer's Needs work) or checks (tests red). It goes on the back event. A send-back without
// it is refused, nothing recorded (T467): every round is counted by its reason, never a guessed one.
//
// For review, repeat --class for each distinct kind of finding. The back event stores them in classes.
//
// An agy member (T235, core/agy-member.mjs) or a Codex one (T645, core/codex-member.mjs) runs one headless turn at a
// time and has no mailbox, so any reply to one whose run has ended resumes its recorded conversation the same way
// (AGENT=agy or codex, on the model and effort it ran): a send-back on the card's branch, a plain answer on the branch
// it was last on.
//
// A study's look goes first (T436, core/study-first.mjs): a review send-back (--why review) on a card whose study
// page was published (previews publish --card --study) after its last look, or with no look yet, is refused before anything is
// recorded: post the study look first. `--blocks "<what stops the designer seeing or hearing it>"` lets a send-back through
// before the look (a crash, a page that doesn't load); it goes on the line and the back event.
//
//   ringmaster reply --back --why review --class regression --blocks "<what>" <member> "<what to fix>"
//
// The designer approves each review send-back (T462, core/review-gate.mjs) in a project whose config has
// "reviewApproval": true: --why review or pictures is refused unless the card's latest send-back decide
// (ringmaster review-ask) is answered "Send it back…" and no send-back has used it; the back event names it (`approval`).
// conflict, checks and designer aren't gated. Switch off: unchanged. A text that starts with several cards ("T6, T7: …")
// needs every one to be on the branch and to have its own go (T907).
//
// A send-back goes on the metrics events log (T179, core/metrics-events.mjs) as {kind: "back", code, member, branch, why}: the
// card's branch (--branch, else the member's when the text names its card, else its latest done's) and its code: the card
// the send-back names (T463: the text's leading card code, or --branch's first), else the branch's first, else the done
// line's leading one, for a done on that branch; one event for each card the text starts with (T907). A plain reply
// logs nothing; the harness's rebase notices log their own, why conflict (core/notices.mjs, T376).
//
//   ringmaster reply --stop <member> "<the designer's words>"
//
// --stop (T433) relays a designer's stop: their words unchanged, then the fixed line STOP_LINE, nothing added. The line
// carries `stop: true` and `supersedes`: the times (`at`) of every instruction the PM relayed on the member's card
// before it (its answer lines on the branch it is on, notices and earlier stops aside). Every reply line carries that
// branch, so a stop never reaches another card's lines or sessions (core/stop-relay.mjs). The inbox is the
// mark's home: it outlives the member's compaction and restart, unlike its context-handoff.md (the member overwrites
// that at its next ask, and it shows only after a compaction). The member's SessionStart hook (core/member-notes.mjs)
// reads it back after either, so a voided instruction a compacted summary kept is named void again.
//
//   ringmaster reply --wake [--branch <branch>] <member> "<notes>"
//
// --wake (T452) sends the designer's held notes from a card chat (core/card-note.mjs, the board's Wake): an idle member
// gets the line through its mailbox, a working one through its hook; an exited one has its conversation for the card's
// branch (--branch, else the one it was last opened on) resumed as --back does, with the notes as its prompt. It is not
// a send-back: no `back: true` on the line and no back event.
//
// A send-back on a card's branch (T452) carries that card's held notes: they are added to its text (and so to a resumed
// member's prompt), and marked sent on the card's thread. One for several cards keeps whose notes are whose on the line
// (`cardNotes`, the end of its text), so each card's picture allowance comes from its own (T922, core/capture-limit.mjs).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CLAUDE_PROJECTS, DATA, INBOX, NAME, PROJECT, QUEUE, STATE, TEAM, needProject, projectPaths, rel } from "./paths.mjs";
import { openAsks, replyAsk } from "./asker.mjs";
import { isIdle } from "./notices.mjs";
import { REGISTRY, entries, inTree, lastAll, liveSessions, recordedFor, seesProcesses } from "./sessions.mjs";
import { slotClaude, slotLoop, pending } from "./slots.mjs";
import { readJson, writeJson } from "./queue-lib.mjs";
import { logPm } from "./pm-log.mjs";
import { REVIEW_CLASSES, reviewClasses } from "./review-classes.mjs";
import { BACK_WHY, eventsFile } from "./metrics-events.mjs";
import { branchCodes, notTask } from "./board/origins.mjs";
import { STOP_LINE, relayedOnCard } from "./stop-relay.mjs";
import { lookFirst, readEvents } from "./study-first.mjs";
import { previewsDir } from "./previews.mjs";
import { forMember, heldNotes, markSent } from "./card-note.mjs";
import { approvalHere } from "./review-gate.mjs";
import { backCard, branchOf, cardsOn, isCard, leadCards, memberOn, otherCard, wrongBranch } from "./back-branch.mjs";
/** A member that runs one headless turn at a time, with no mailbox: on Antigravity (T235) or Codex (T645). */
const headless = (agent) => agent === "agy" || agent === "codex";

needProject();
// `--` ends the flags (T452): the words after it are the message, whatever they read (a Stop's words can be "--back")
const all = process.argv.slice(2), dd = all.indexOf("--");
const argv = dd >= 0 ? all.slice(0, dd) : all, after = dd >= 0 ? all.slice(dd + 1) : [];
// --why (T376): why the work goes round again, on the back event; a send-back needs it (T467)
const wi = argv.indexOf("--why");
const whyArg = wi >= 0 ? argv[wi + 1] : undefined;
if (wi >= 0 && !BACK_WHY.includes(whyArg ?? "")) { console.error(`ringmaster reply: --why is one of ${BACK_WHY.join(", ")}${whyArg ? `, not "${whyArg}"` : ""}`); process.exit(2); }
// --blocks (T436): what stops the designer seeing or hearing the study, for a review send-back before its look
const ki = argv.indexOf("--blocks");
const blocks = ki >= 0 ? String(argv[ki + 1] ?? "").trim() : undefined;
if (ki >= 0 && (!blocks || blocks.startsWith("--"))) { console.error('ringmaster reply: --blocks "<what stops the designer seeing or hearing it>" needs its words'); process.exit(2); }
let args = argv.filter((_, i) => !(wi >= 0 && (i === wi || i === wi + 1)) && !(ki >= 0 && (i === ki || i === ki + 1)));
const back = args.includes("--back");
if (back && wi < 0) { console.error(`ringmaster reply --back: say why the work goes round again with --why, one of ${BACK_WHY.join(", ")} (e.g. ringmaster reply --back --why review --class requirement <member> "<what to fix>"). Nothing recorded.`); process.exit(2); }
let classes;
if (back && whyArg === "review") {
  const parsed = reviewClasses(args);
  if (!parsed) {
    console.error(`ringmaster reply --back --why review: give --class once per kind of finding, one of ${REVIEW_CLASSES.join(", ")}. Nothing recorded.`);
    process.exit(2);
  }
  classes = parsed.classes;
  args = parsed.rest;
} else if (back) {
  // Only a review has classes: any other --why drops them, so the text starts with its own words (T887). Leave other flags and the words after -- alone.
  args = args.filter((arg, i) => arg !== "--class" && (args[i - 1] !== "--class" || arg.startsWith("--")));
}
const end = args.includes("--end"), ack = args.includes("--ack");
if ((end || ack) && (argv.filter(a => a.startsWith("--")).length !== 1 || wi >= 0 || ki >= 0)) {
  console.error("ringmaster reply: --end and --ack each go alone");
  process.exit(2);
}
const stop = args.includes("--stop");
const wake = args.includes("--wake");
// --card-note (T452): a note the designer sent from a card chat to a working member (core/card-note.mjs): a plain line,
// tagged so it answers none of the member's open questions or blockers
const cardNote = args.includes("--card-note");
if (cardNote && (back || stop || wake || wi >= 0 || ki >= 0)) { console.error("ringmaster reply: --card-note goes alone: it relays a card-chat note to a working member"); process.exit(2); }
if (wake && (back || stop || wi >= 0 || ki >= 0)) { console.error("ringmaster reply: --wake goes alone (--branch aside): it sends the designer's held card-chat notes, not a send-back or a stop"); process.exit(2); }
if (stop && (back || wi >= 0 || argv.includes("--branch"))) { console.error("ringmaster reply: --stop goes alone (no --back, --why or --branch): it relays the designer's stop on the card the member is on"); process.exit(2); }
if (ki >= 0 && !back) { console.error("ringmaster reply: --blocks goes with --back (a send-back before the study's look)"); process.exit(2); }
if (wi >= 0 && !back) { console.error("ringmaster reply: --why goes with --back (why the work is sent back)"); process.exit(2); }
const bi = args.indexOf("--branch");
let brArg = bi >= 0 ? args[bi + 1] : "";
// --card (T907) names the card where the branch's name doesn't
const ci = args.indexOf("--card");
const cardArg = ci >= 0 ? args[ci + 1] ?? "" : "";
if (ci >= 0 && (!back || !isCard(cardArg) || notTask(cardArg))) { console.error(`ringmaster reply: --card <ID> goes with --back and takes a card's code (--card T5)${cardArg && back ? `, not "${cardArg}"` : ""}. Nothing recorded.`); process.exit(2); }
let [who, ...flagged] = args.filter((a, i) => (ci < 0 || (i !== ci && i !== ci + 1)) && a !== "--end" && a !== "--ack" && a !== "--back" && a !== "--stop" && a !== "--wake" && a !== "--card-note" && (bi < 0 || (i !== bi && i !== bi + 1)));
// a send-back may name the card in place of its member (T887): the one working it, said; refused when none or several are
let namedCard = "";
if (back && isCard(who) && !lastAll()[who]) {
  const on = memberOn(who, lastAll());
  if (on.why) { console.error(`ringmaster reply --back: ${on.why}`); process.exit(2); }
  if (brArg && brArg !== on.branch) { console.error(`ringmaster reply --back: ${who} is on ${on.branch || "no recorded branch"} (${on.who}), not --branch ${brArg}: name the member, or leave --branch out. Nothing recorded.`); process.exit(2); }
  if (cardArg && cardArg !== who) { console.error(`ringmaster reply --back: you named ${who} and --card ${cardArg}: name one of them. Nothing recorded.`); process.exit(2); }
  // the text may start with the branch's other cards too: checked with the branch, below
  const leads = leadCards([...flagged, ...after].join(" ")), other = leads.includes(who) ? "" : leads[0];
  if (other) { console.error(`ringmaster reply --back: you named ${who}, but the text starts with ${other}: name ${other} to send it there, or start the text with ${who}. Nothing recorded.`); process.exit(2); }
  console.log(`${who} is ${on.who}'s card (${on.branch}): sending it to ${on.who}`);
  namedCard = who; who = on.who; brArg ||= on.branch;
}
// --branch names the card: a send-back's, or an agy member's open question's (T235)
if (bi >= 0 && (!brArg || (!back && !wake && !headless(lastAll()[who]?.agent)))) { console.error('usage: ringmaster reply --back --why <why> [--branch <branch>] <member> "<what to fix>"  (or, to an agy member, ringmaster reply [--branch <branch>] <member> "<answer>")'); process.exit(2); }
const words = [...flagged, ...after];
let text = words.join(" ").trim();
if ((ack && (words.length || !who)) || ((end || ack) && who === "asker")) {
  console.error('usage: ringmaster reply --ack <member> or ringmaster reply --end <member> "<why>"');
  process.exit(2);
}
if (!who || (!ack && !text)) { console.error('usage: ringmaster reply [--back --why <why>|--stop] <member> "<answer>"'); process.exit(2); }
if ((stop || wake || cardNote) && who === "asker") { console.error(`ringmaster reply: ${stop ? "--stop" : wake ? "--wake" : "--card-note"} is for a member, not the asker`); process.exit(2); }
// the asker's one-line ask (T339): `ringmaster reply asker [Qn|<card>] "<answer>"` answers it; the asker resumes its
// thread with it. A card chat's ask (T451) is filed under the card's id: a first word that names an open ask is its id
if (who === "asker") {
  const [first, ...rest] = words;
  const id = rest.join(" ").trim() && (/^Q\d+$/.test(first ?? "") || openAsks(projectPaths(PROJECT)).some(a => a.id === first)) ? first : "";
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
// T428: whether the member's Claude runs is read from its process, so a sweep that can't see processes (a sandbox) can't
// say: refused before anything is recorded
if (!seesProcesses()) { console.error(`ringmaster reply: this shell can't see the machine's processes (a sandbox?), so it can't tell whether ${who}'s Claude runs: re-run it outside the sandbox. Nothing recorded.`); process.exit(1); }
const file = `${INBOX}/${who}.jsonl`;
const lines = (() => { try { return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } })();
// a harness notice (a rebase notice) answers nothing the member asked
// nor does a card-chat note or Wake (T452): the designer's words from the board, not the PM's answer
const open = lines.findLast(l => ["question", "blocked", "answer", "ack"].includes(l.kind) && !l.notice && !l.cardNote);
// the card's branch: named, else its latest done's (a send-back resumes the conversation recorded for it)
const lastDone = lines.findLast(l => l.kind === "done");
// a send-back goes to the member on the card it names (T463, core/back-branch.mjs): refused, nothing recorded, when the
// member is on another branch; when it is on the card, the card's branch is the one it is on
const onCard = !back ? null : cardArg && !brArg ? { code: cardArg, branch: "" } : backCard(text, brArg);
const current = back ? lastAll()[who]?.branch : "";
const reg = back ? readJson(REGISTRY, {}) ?? {} : {};
// A legacy done without a branch has no other conversation to resume.
if (back && !onCard && current && lastDone?.branch && current !== lastDone.branch) {
  const id = branchCodes(current)[0];
  const here = id ? `${current} (${id})` : current;
  console.error(`ringmaster reply --back: ${who} is on ${here}, but its latest done is on ${lastDone.branch}. Resend with --branch ${current} or ${id ? `lead the text with ${id}` : "name the card with --card <ID>"}. Nothing recorded.`);
  process.exit(2);
}
let cardBranch = () => "";
if (onCard) {
  const inboxes = () => Object.fromEntries((() => { try { return fs.readdirSync(INBOX); } catch { return []; } })().filter(f => f.endsWith(".jsonl")).map(f => [f.slice(0, -6), (() => { try { return fs.readFileSync(`${INBOX}/${f}`, "utf8").split("\n").map(l => { try { return l ? JSON.parse(l) : null; } catch { return null; } }).filter(Boolean); } catch { return []; } })()]));
  cardBranch = c => branchOf(c, { history: reg.history, last: reg.last, inboxes: inboxes() });
  // --card on a branch whose name has no code: the member's own, unless the card has a branch elsewhere
  if (cardArg && !brArg && current && !branchCodes(current).length && !cardBranch(cardArg)) brArg = current;
  const why = wrongBranch({ who, text: cardArg || text, brArg, current, alive: Boolean(slotClaude(who)) || liveSessions().some(s => inTree(s.cwd, `${TEAM}/${who}`)), cardBranch });
  if (why) { console.error(`ringmaster reply --back: ${why}`); process.exit(2); }
}
const branch = brArg || (onCard || !lastDone ? current : "") || lastDone?.branch;
// every line carries the card it is for (T433): a send-back's branch, the very one it resumes (none when it has none),
// else the one the member was last opened on, so a stop voids only its own card's lines and shows only on that card
// (core/stop-relay.mjs)
const refused = !end && !ack && !back && !wake && !cardNote && !stop && open?.launchRefused && lines.indexOf(open) > lines.lastIndexOf(lastDone);
const card = (back ? branch : brArg || (refused && open.branch) || lastAll()[who]?.branch) || null;
// a wake resumes the card's conversation: with none recorded on any branch it has nothing to name (T452)
if (wake && !card) { console.error(`ringmaster reply --wake: no branch is recorded for ${who}: name the card's with --branch <branch>. Nothing recorded.`); process.exit(2); }
// the cards sent back (T887, T907): each one the text starts with, else the one named (--card, or in the member's place),
// else the branch's first. The branch's are its name's, else its own latest done's or its brief's: a done on another
// branch says nothing of this one (T545's send-back read T535's)
const leads = back ? leadCards(text) : [], naming = namedCard || cardArg;
const onBranch = back ? cardsOn(branch, lines, [...(Array.isArray(reg.history?.[who]) ? reg.history[who] : []), lastAll()[who]]) : [];
// --card is believed only for a card no other branch holds, by a branch named for it or a member's brief (T922): its held
// notes would go to the wrong member
const heldOn = cardArg && branch && !onBranch.length ? cardBranch(cardArg) || memberOn(cardArg, lastAll()).branch : "";
if (heldOn && heldOn !== branch) {
  console.error(`ringmaster reply --back: --card ${cardArg}, but ${cardArg} is on ${heldOn}, and nothing on ${branch} names it: send it to the member that holds ${heldOn}, or with --branch ${heldOn}. Nothing recorded.`);
  process.exit(2);
}
const cards = onBranch.length ? onBranch : naming ? [naming] : branch ? [] : leads;
if (back && branch && !cards.length) {
  console.error(`ringmaster reply --back: ${branch} names no card, and no done or brief on it does: say whose work goes back with --card <ID> (ringmaster reply --back --why ${whyArg} --branch ${branch} --card <ID> ${who} "<what to fix>"). Nothing recorded.`);
  process.exit(2);
}
if (naming && !cards.includes(naming)) {
  console.error(`ringmaster reply --back: ${cardArg ? `--card ${cardArg}` : `you named ${naming}`}, but ${branch || "the latest done"} is ${cards.join(", ")}'s: name one of its cards, or ${naming}'s branch with --branch. Nothing recorded.`);
  process.exit(2);
}
// however the cards were found, the text can't start with another's
const other = otherCard(text, cards) || (naming && leads.length && !leads.includes(naming) ? leads[0] : "");
if (back && other) {
  console.error(`ringmaster reply --back: this goes to ${who} on ${branch || "no recorded branch"} (${naming && cards.includes(other) ? naming : cards.join(", ")}), but the text starts with ${leads.length > 1 ? `${leads.join(", ")}, and ${other} isn't its card` : other}: send ${leads.length > 1 ? `${other}'s part` : "it"} to ${other}'s member or branch, or start the text with ${naming || cards[0]}. Nothing recorded.`);
  process.exit(2);
}
const codes = !back ? [] : leads.length ? leads : [naming || cards[0]].filter(Boolean);
// a review send-back waits for the study's look (T436): refused, nothing recorded
if (back && whyArg === "review" && !blocks) for (const code of codes) {
  const q = readJson(QUEUE, {});
  const wait = lookFirst(code, { project: NAME, dir: previewsDir(), looks: Array.isArray(q?.look) ? q.look : [], decides: Array.isArray(q?.decide) ? q.decide : [], events: readEvents(DATA) });
  if (wait) {
    console.error(`ringmaster reply --back: ${code}'s study page ${wait.page} was published ${new Date(wait.published).toISOString()}, ${wait.look === null ? "and it has no look yet" : `after its last look (${new Date(wait.look).toISOString()})`}. Post the study look first, as ${wait.id}, of ${wait.file}: ringmaster looks add '${JSON.stringify({ id: wait.id, title: "<title>", what: "<what to look at>", study: true, link: wait.url })}'${wait.open.length ? ` (${wait.open.join(", ")} on the board ${wait.open.length === 1 ? "shows" : "show"} the older page: ${wait.open.map(id => `ringmaster withdraw ${id} '<why>'`).join(", ")})` : ""}. Run the review beside it; review findings go in the look's text or the next round. Only a defect that stops the designer seeing or hearing it goes back before the look: ringmaster reply --back --why review --class regression --blocks "<what stops it>" ${who} "<what to fix>". Nothing recorded.`);
    process.exit(2);
  }
}
// the designer approves each review send-back (T462, core/review-gate.mjs) where the project's reviewApproval is on:
// refused, nothing recorded, unless each card's latest send-back decide is answered "Send it back" and still unused
const approved = back ? (codes.length ? codes : [null]).map(code => ({ code, ...approvalHere(code, whyArg) })) : [];
const unapproved = approved.find(a => !a.ok);
if (unapproved) { console.error(`ringmaster reply --back: ${unapproved.why}`); process.exit(2); }
// a stop with no card would void nothing and show on no card: refused, nothing recorded
if (stop && !card) { console.error(`ringmaster reply --stop: no branch is recorded for ${who} (ringmaster team records one at every open), so the stop can't name its card or void what came before it. Nothing recorded. Open ${who} on its card (ringmaster team ${who} <branch> <brief>, which records the branch), then run ringmaster reply --stop again; a plain reply would void nothing.`); process.exit(2); }
// Headless workers resume only for an answer to their outstanding question or
// blocker. The registry can still name a previous worker while a new slot starts.
const last = lastAll()[who];
const agyOn = brArg || last?.branch;
const asked = open && ["question", "blocked"].includes(open.kind) && lines.indexOf(open) > lines.lastIndexOf(lastDone) ? open : null;
if (ack) {
  if (!asked) { console.log(`${who} has no open question or blocker.`); process.exit(0); }
  // The latest line closes the ask. Only answers reach the mailbox, the
  // member hook and the designer stop relay's list of PM instructions.
  fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), kind: "ack", text: asked.kind, branch: asked.branch ?? card }) + "\n");
  console.log(`Closed ${who}'s ${asked.kind} without sending a message or resuming.`);
  process.exit(0);
}
if (end) {
  if (last?.agent === "agy") {
    console.error(`ringmaster reply --end is not supported for Antigravity members. A running worker can still report. Nothing recorded.`);
    process.exit(2);
  }
  if (!card) { console.error(`ringmaster reply --end: no branch is recorded for ${who}. Nothing recorded.`); process.exit(2); }
  text = `stop now, no report: ${text}`;
}
const plain = !end && !back && !wake && !cardNote && !stop;
const member = entries().find(e => e.name === who);
const rec = card ? recordedFor(who, card) : null;
const codex = rec?.agent === "codex";
const active = readJson(path.join(STATE, "slots", who + ".run.json"), null);
const changed = (active && (active.branch !== card || active.env?.RINGMASTER_PROJECT !== PROJECT || active.cwd !== (member?.tree || path.join(TEAM, who)))) || last?.branch !== card || last?.session !== rec?.session || (member?.branch && member.branch !== card);
const oldCodex = asked?.branch && recordedFor(who, asked.branch)?.agent === "codex";
// Wake updates last.at without answering the question. Only the same thread may still take it.
const woke = asked && lines.slice(lines.indexOf(asked) + 1).some(l => l.wake && l.branch === card &&
  l.targets?.some(t => t.session === rec?.session && t.branch === card && t.project === PROJECT));
if ((plain && !refused && asked && (oldCodex || last?.agent === "codex" || codex) &&
    (changed || asked.branch !== card || (!woke && !(Date.parse(asked.at) >= last?.at)) || pending(who))) ||
    (wake && codex && (changed || pending(who) || slotClaude(who)))) {
  console.error(`ringmaster reply: ${who}'s assignment changed or is busy. Check the current card and thread. Nothing recorded.`);
  process.exit(1);
}
const agyAnswer = !refused && (plain || stop) && headless(last?.agent) && !!asked && (asked.branch ?? last.branch) === agyOn;
fs.mkdirSync(INBOX, { recursive: true });
// A resumed Codex hook takes its own notes, including notes held while waiting
// for the PM. Never copy a targeted note into a different worker's prompt.
// A send-back takes the notes of the cards it goes to (`codes`), never another's on the same branch (T907).
const P = projectPaths(PROJECT);
const requested = wake && /^pending-note ([A-Z]{1,4}\d+[a-z]?) ([a-f0-9-]+)$/.exec(text);
const folded = (back || requested || (agyAnswer && codex && !stop)) && card
  ? (requested ? [requested[1]] : back ? codes : branchCodes(card)).map(id => ({ id, notes: heldNotes(P, id) })).filter(c => c.notes.length) : [];
const targets = [], cardNotes = {};
for (const c of folded) {
  for (const n of c.notes) {
    if (codex && n.member === who && n.target?.project === PROJECT && n.target.branch === card && n.target.session === rec.session)
      targets.push(n.target);
  }
  c.notes = c.notes.filter(n => !n.target);
  if (back && c.notes.length) text += cardNotes[c.id] = `\n\n${forMember(c.id, c.notes)}`;
}
if (requested && !targets.some(t => t.key === requested[2])) {
  console.error("ringmaster reply: the pending note or its conversation changed. Nothing recorded.");
  process.exit(1);
}
if (requested) {
  const legacy = folded.filter(c => c.notes.length).map(c => forMember(c.id, c.notes));
  text = [...legacy, "Read the pending designer notes supplied by the member hook."].join("\n");
}
// Before anything is delivered (T907): one event per card, at one time, each counting its own round and using up its own
// approval. In one write, so a failed one uses up none; without them the send-back is refused, or its approval could be used again.
if (back) try {
  const at = new Date().toISOString(), file = eventsFile(DATA);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, approved.map(({ code, id }) => JSON.stringify({ at, kind: "back", code, member: who, branch: branch ?? null, why: whyArg, ...(classes ? { classes } : {}), ...(blocks ? { blocks } : {}), ...(id ? { approval: id } : {}) }) + "\n").join(""));
} catch (e) {
  console.error(`ringmaster reply --back: the send-back can't be logged (${e.message}), so it wasn't sent: fix that, then send it again. Nothing recorded.`);
  process.exit(1);
}
// a member with no Claude running: the send-back resumes its conversation (in its slot, for a pool member). Whether it
// runs is read from its slot and its process (T428), never from the watchdog's last tick (watch.json), which can be 5
// minutes old: a member that exited since read as working, and nothing woke it.
let slotted = false, alive = false, by = "", unread = null;
const running = () => Boolean(slotClaude(who)) || liveSessions().some(s => inTree(s.cwd, `${TEAM}/${who}`));
// a working member's hook (core/member-notes.mjs, T65) shows it on its next tool call; an idle one's mailbox (T101) puts
// it in as its next prompt, when its session has one: the mod's heartbeat (STATE/mailbox/<name>.json, every few seconds)
// is under a minute old. A member started before the mailbox has none, so the PM still sends it by hand.
// State that can't be read never keeps the line out of the inbox (T965): it is written with no `by`, then said below.
const mailboxLive = () => { const at = Date.parse(readJson(`${STATE}/mailbox/${who}.json`, {})?.at ?? ""); return Date.now() - at < 60_000; };
try {
  slotted = entries().some(e => e.name === who && e.slot) || Boolean(slotLoop(who));
  alive = running();
  by = !alive ? "" : !isIdle(who) ? "hook" : mailboxLive() ? "mailbox" : "";
} catch (e) { unread = e; }
// a stop: the designer's words exactly as given (only the shell's argument split joined back), then the fixed line
const said = stop ? words.join(" ") : "";
const stopFields = stop ? { stop: true, said, supersedes: relayedOnCard(lines, card).map(l => l.at) } : {};
fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), kind: "answer", ...(targets.length ? { targets } : {}), text: stop ? `${said}\n\n${STOP_LINE}` : text, ...(by ? { by } : {}), ...(back ? { back: true } : {}), ...(codes.length ? { cards: codes } : {}), ...(codes.length > 1 && Object.keys(cardNotes).length ? { cardNotes } : {}), ...(wake ? { wake: true } : {}), ...(wake || cardNote ? { cardNote: true } : {}), ...(card ? { branch: card } : {}), ...(blocks ? { blocks } : {}), ...(end ? { end: true } : {}), ...stopFields }) + "\n");
if (end && last?.agent === "codex") {
  console.log(`Recorded the stop for ${who} on ${card} without resuming.`);
  process.exit(0);
}
if (refused) {
  console.log(`Recorded in ${rel(file)}. The Codex launcher was refused before a conversation started. Start the card again when ready.`);
  process.exit(0);
}
if (back) for (const c of folded) markSent(P, c.id, c.notes.map(n => n.at), "back");
if (wake) logPm(`${requested ? "Queued for" : "Sent"} ${who} the designer's held card-chat notes (Wake)`, "other");
if (stop) logPm(`Relayed the designer's stop to ${who}${stopFields.supersedes.length ? `; ${stopFields.supersedes.length} earlier instruction(s) on its card void` : ""}`, "other");
// a send-back goes on the PM's log (T137): to whom, and the first words of why
if (back) logPm(`Sent ${who}'s work back: ${text.split("\n")[0]}`, "back");
if (unread) {
  console.error(`Recorded in ${rel(file)}, but how it reaches ${who} can't be read (${unread.message}): send it with SendMessage too (to ${NAME}-${who}).`);
  process.exit(1);
}
/** The newest Claude conversation in the member's worktree (claude --resume lists them there), or "". */
const newestHere = () => {
  const d = `${CLAUDE_PROJECTS}/${path.resolve(`${TEAM}/${who}`).replace(/[^A-Za-z0-9]/g, "-")}`;
  let best = { id: "", at: 0 };
  try { for (const f of fs.readdirSync(d)) if (f.endsWith(".jsonl")) { const at = fs.statSync(`${d}/${f}`).mtimeMs; if (at > best.at) best = { id: f.slice(0, -6), at }; } } catch {}
  return best.id;
};
/** The exact line that resumes the member by hand, when no conversation is recorded for `on`. */
const resumeLine = (on) => { const id = newestHere(); return `RESUME=${id || "<session id>"} ringmaster team ${who} ${on ?? "<branch>"} -${id ? ` (the newest conversation in ${who}'s worktree: check it is this card's)` : ` (claude --resume in ${TEAM}/${who} lists them)`}`; };
// A headless member between runs has no mailbox. A plain answer or a stop resumes it only with a question
// or blocker open on that branch (--branch, else the one it was last on): asked after its latest done, unanswered
// until now. A reply to a done or merged card is only recorded.
if (((back || wake) && !alive) || (agyAnswer && slotted && !alive)) {
  if (!rec?.session) {
    if (agyAnswer) { console.error(`Recorded in ${rel(file)}, but not resumed: no conversation of ${who}'s is recorded for ${agyOn}.`); process.exit(1); }
    if (wake) { console.error(`Recorded in ${rel(file)}, but not resumed: ${who}'s Claude has exited and no conversation of ${who}'s is recorded for ${card}. This resumes one by hand:\n  ${resumeLine(card)}`); process.exit(1); }
    console.error(`Recorded in ${rel(file)}, but not resumed: ${who}'s Claude has exited, and ${branch ? `no conversation of ${who}'s is recorded for ${branch}` : `${who}'s latest done names no branch`}. ${branch ? "" : "Name it with --branch <branch>, or "}This resumes one by hand:\n  ${resumeLine(branch)}`);
    process.exit(1);
  }
  const on = agyAnswer ? agyOn : wake ? card : branch;
  const heading = wake ? "The designer's notes from the card chat (ringmaster reply --wake)"
    : agyAnswer ? "The PM answers (ringmaster reply)" : "The PM sends your work back (ringmaster reply --back)";
  let action;
  if (rec.agent === "codex") {
    action = back && whyArg === "conflict" ? "Ringmaster Codex conflict send-back."
      : back && !wake
      ? `Fix the review findings on ${on}, rerun the touched tests and update the report in codex-finish.`
      : `Continue the same task on ${on} using the Codex worker instructions below.`;
  } else {
    action = wake ? `Act on them in this same task, on ${on}, and report done when finished (or report.sh question / blocked).`
      : agyAnswer ? `Carry on with your task on ${on}, and report done when finished (or report.sh question / blocked again).`
      : `Act on it in this same task, on ${on}: fix, commit, and report done again when finished.`;
  }
  const prompt = `${heading}:\n\n${text}\n\n${action}`;
  const here = path.dirname(fileURLToPath(import.meta.url));
  // (its own model is the recorded one, not the PM's override: MODEL_FROM says so to the launch's stamp, T467)
  const agent = headless(rec.agent) ? { AGENT: rec.agent, ...(rec.model ? { MODEL: rec.model, MODEL_FROM: "recorded" } : {}), ...(rec.effort ? { EFFORT: rec.effort, EFFORT_FROM: "recorded" } : {}) } : {};
  const r = spawnSync("bash", [`${here}/team.sh`, who, on, rec.task || "-"], { env: { ...process.env, RESUME: rec.session, PROMPT: prompt, ...agent }, encoding: "utf8" });
  if (r.status !== 0) { console.error(`Recorded in ${rel(file)}, but resuming ${who} failed:\n${(r.stderr || r.stdout).trim()}`); process.exit(1); }
  // the prompt carries it: its hook mustn't show the same line again in the resumed conversation
  writeJson(`${STATE}/member-notes/${who}.json`, { session: rec.session, n: fs.readFileSync(file, "utf8").split("\n").filter(Boolean).length });
  console.log(wake
    ? `Recorded in ${rel(file)}: ${who} had exited, so its conversation for ${on} resumes${slotted ? " in its slot window" : " in a new window"} with the designer's notes as its prompt.`
    : agyAnswer
    ? `Recorded in ${rel(file)}: ${who} runs on ${last.agent} and its run had ended, so its conversation on ${on} resumes in its slot with this as its prompt; no SendMessage (it has none).`
    : `Recorded in ${rel(file)}: sent back. ${who} had exited, so its conversation for ${branch} resumes${slotted ? " in its slot window" : " in a new window"} with this as its prompt; no SendMessage needed. Its card reads Building until its next done.`);
  process.exit(0);
}
const note = wake ? "the designer's held card-chat notes" : cardNote ? "the designer's card-chat note (it answers nothing open)" : stop ? `the designer's stop, verbatim plus "${STOP_LINE}"${stopFields.supersedes.length ? `; ${stopFields.supersedes.length} earlier relayed instruction(s) on its card marked superseded` : ""}` : back ? `sent back: its card reads Building until its next done` : asked ? `answers its ${open.kind === "blocked" ? "blocker" : "question"} "${open.text}"` : `(${who} had nothing open; recorded anyway)`;
// an agy member with no run going and nothing open on that branch: recorded only (it has no mailbox; nothing wakes it)
if (!back && headless(last?.agent) && !running()) {
  console.log(`Recorded in ${rel(file)}, not resumed: ${who} runs on ${last.agent} and has no question or blocker open on ${agyOn ?? "its branch"} (its card is done, or it asked elsewhere: --branch names the card). To send finished work back, ringmaster reply --back --why <why> ${who} "<what to fix>".`);
  process.exit(0);
}
// a Claude that has exited (T428): no hook or mailbox shows it the line, so it is never "working"
if (!alive) {
  const rec = recordedFor(who, brArg || last?.branch || "");
  const on = brArg || last?.branch;
  console.log(`Recorded in ${rel(file)}: ${note}. ${who}'s Claude has exited, so nothing shows it this line until it is resumed: ${rec?.session ? `RESUME=${rec.session} ringmaster team ${who} ${on} ${rec.task || "-"}` : `no conversation of ${who}'s is recorded for ${on ?? "its branch"}; ${resumeLine(on)}`} resumes it (it reads the line on its first tool call).`);
  process.exit(0);
}
console.log(by === "hook"
  ? `Recorded in ${rel(file)}: ${note}. ${who} is working: its hook shows it on its next tool call, no SendMessage needed.`
  : by === "mailbox"
    ? `Recorded in ${rel(file)}: ${note}. ${who} is idle: its mailbox puts it in as its next prompt within seconds, no SendMessage needed.`
    : `Recorded in ${rel(file)}: ${note}. ${who} is idle, so send it with SendMessage too (to ${NAME}-${who}): its session has no mailbox (started before it), and no hook runs until it's woken.`);
