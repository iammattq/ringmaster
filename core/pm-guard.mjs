#!/usr/bin/env node
// The PM's turn guard: a Stop hook, set in core/settings/pm-settings.json, which only the PM loads (`ringmaster pm`
// passes it with --settings and sets RINGMASTER_PM=1). It won't let the PM end a turn while the designer has unhandled
// answers on the board the doorbell didn't ring (or the PM didn't park, T286), while a member's question or blocker has no answer (`ringmaster reply`), while the board is
// more than 15 minutes old (counting only time with work running, T293) with a member whose Claude runs with no now (else it refreshes the PM's line itself, T363), while a queued card waits with no hold, or while a held card's --after cards are all done and it is neither started nor held again (T435). One nudge per stop: if the PM was already sent
// back once (stop_hook_active), it lets the turn end, so it can't loop; except two checks that refuse every stop (T571): a
// passed PR nothing on the designer's board names, and a choice offered in a reply's Options with no decide (each has a
// way out the PM can always take). On an /ask turn it sends back only an answer that turns to other news (T120, T198) or
// gives a card the wrong number of send-backs (T964).
//
// A project adds its own checks with `extraGuards` in its config: scripts run from the project's root with the hook's
// input on stdin, each printing one reason per line to send the PM back for (nothing when all is well).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { ANSWERS, BOARD, CONFIG, DATA, HANDOFF, INBOX, NAME, NEXT, PROJECT, QUEUE, STATE, TAKEN, WATCH, projectPaths, rel } from "./paths.mjs";
import { pastBand, readJson, writeJson } from "./queue-lib.mjs";
import { LOAD_ID } from "./load.mjs";
import { READY_RUNG, blockerWords, freeMembers, outsideReason, holdDrift, holdFacts, holdKey, isCapacityHold, knownCodes, readyHolds, refreshNext, rungHold, startWords, startableHolds } from "./tiers.mjs";
import { namesOf, readCategories } from "./categories.mjs";
import { clearContextWarning, setContextWarning } from "./context-warning.mjs";
import { gateFailures, heldAnswers } from "./looks.mjs";
import { doorbellStatus } from "./doorbell-check.mjs";
import { openAsks } from "./open-asks.mjs";
import { entries, ours, probe } from "./sessions.mjs";
import { lastContext, lastText, tailSince, turnCalls, turnPrompt, turnStart } from "./transcript.mjs";
import { heardFrom, limitOf } from "./checkin.mjs";
import { bellFile, designerHold } from "./board/actions.mjs";
import { chatBacksRefusal } from "./back-count.mjs";
import { ASK_FRAME, askPhrase, filedThisTurn, offTopic } from "./pm-asks.mjs";
import { refreshPmLine } from "./board/pm-line.mjs";
import { readBoardFile, writeBoardFile } from "./status.mjs";
import { readEvents, refused } from "./metrics-events.mjs";
import { poolNames, poolSize, poolSource } from "./pool.mjs";
import { commitTime, pmAlarmReason, readPrs, sentBackBranches, setPr, standingPrAlarms } from "./pr.mjs";
import { choiceReason, offered, readAskerLines, readChoices, recordAsk, settle, standing } from "./choices.mjs";
let input = {};
try { input = JSON.parse(fs.readFileSync(0, "utf8") || "{}"); } catch {}
// Only the PM: `ringmaster pm` sets RINGMASTER_PM=1 (and RINGMASTER_PROJECT, the data's root), whatever folder the session is in.
if (process.env.RINGMASTER_PM !== "1" || !PROJECT) process.exit(0);
const askTurn = turnPrompt(input.transcript_path).includes(ASK_FRAME);
// When this turn began and ended (T202, T221): the check-in timer rings only for an item newer than the end (core/checkin.mjs):
// a member's done or ask from before it came to the PM by its own message. Stamped at every stop, the one after a send-back
// too, so the end is the turn's real end. Not on an /ask turn, which acts on nothing.
if (!askTurn) {
  const start = turnStart(input.transcript_path);
  // and when each member's newest message came in (T239), kept from stamp to stamp: a done it brought is the PM's; read
  // back to the last stamp's end, not a fixed tail (T362)
  const prev = readJson(`${STATE}/pm-turn.json`, {}) ?? {}, heard = { ...(prev.heard ?? {}) };
  for (const [who, at] of Object.entries(heardFrom(tailSince(input.transcript_path, Date.parse(prev.end) || start), NAME))) if (!(Date.parse(heard[who]) >= Date.parse(at))) heard[who] = at;
  if (start) writeJson(`${STATE}/pm-turn.json`, { start: new Date(start).toISOString(), end: new Date().toISOString(), ...(Object.keys(heard).length ? { heard } : {}) });
}
// The every-stop checks (T571, D-idlewait3): finished work no item on the designer's board names, and a choice offered in
// a reply's Options with no decide covering it. Not skipped when the PM was already sent back once (stop_hook_active):
// each has a way out the PM can always take (a decide or look, a closed PR, `ringmaster ask --settled`), and a note
// (`ringmaster say`) is none of them. Not on an /ask turn, which can act on nothing: its Options are recorded for the next.
const hard = [];
if (askTurn) {
  try { recordAsk(STATE, input.last_assistant_message ?? lastText(input.transcript_path), Date.now(), turnStart(input.transcript_path) || Date.now()); } catch {}
} else {
  try {
    const queue = readJson(QUEUE, {}) ?? {};
    const inboxes = {};
    for (const f of (() => { try { return fs.readdirSync(INBOX); } catch { return []; } })()) if (f.endsWith(".jsonl")) inboxes[f.slice(0, -6)] = fs.readFileSync(`${INBOX}/${f}`, "utf8").split("\n").map(l => { try { return l ? JSON.parse(l) : null; } catch { return null; } }).filter(Boolean);
    const landing = new Set([].concat(readJson(`${STATE}/held-merges.json`, []) ?? []).map(h => h?.branch).filter(Boolean));
    const items = standingPrAlarms(readJson(WATCH, {})?.pm, readPrs(), queue, Date.now(), { building: sentBackBranches(inboxes), landing, answered: readEvents(DATA), headAt: commitTime });
    // watch.json's pm and prs.json are only as fresh as the last tick (T597): before refusing, each PR is read again, so
    // one merged or closed outside ringmaster since doesn't refuse until the next tick
    const text = pmAlarmReason(items.filter(stillOpen));
    if (text) hard.push(["pr-passed-idle", text]);
  } catch (e) { console.error(`pm-guard: the passed-PR check failed (${e?.message ?? e})`); }
  try {
    const c = readChoices(STATE);
    const questions = [].concat(readJson(`${DATA}/questions.json`, []) ?? []);
    const all = offered({ asker: readAskerLines(DATA), asks: c.asks, answers: readJson(`${DATA}/question-answers.json`, {}) ?? {}, questions });
    const { open, covered } = standing(all, { queue: readJson(QUEUE, {}) ?? {}, questions, settled: c.settled, since: Date.parse(c.since) || 0 });
    for (const x of covered) settle(STATE, x.id, x.by === "decide" ? `covered by ${x.item}` : `the designer picked in ${x.item}`, x.by);
    const text = choiceReason(open);
    if (text) hard.push(["choice-open", text]);
  } catch (e) { console.error(`pm-guard: the open-choice check failed (${e?.message ?? e})`); }
}
/** T964 (the PM told the designer twice that T936 had been sent back four times; the log had none): why its last message's
 *  send-back count is wrong, or "". */
function wrongBacks(said) {
  try {
    const wrong = chatBacksRefusal(said, readEvents(DATA));
    return wrong && `Your message gives the wrong number of send-backs for ${wrong}, and correct it for the designer in this turn. Safety review rounds aren't send-backs.`;
  } catch (e) { console.error(`pm-guard: the send-back count check failed (${e?.message ?? e})`); return ""; }
}
/**
 * Whether a passed-PR alarm's PR is still open now (T597), read again at the refusal: its branch's tip is in main (a
 * merge by hand, a fast-forward included), or GitHub says the PR isn't open (merged or closed there), clears it; the
 * record is updated so the watchdog's next tick agrees. A read that fails leaves the alarm standing.
 */
function stillOpen(item) {
  const git = (...a) => spawnSync("git", ["-C", PROJECT, ...a], { encoding: "utf8", timeout: 5_000 });
  const tip = git("rev-parse", "--verify", "-q", `refs/heads/${item.branch}^{commit}`).stdout?.trim();
  const rec = readPrs()[item.branch];
  if (tip && rec?.head && tip === rec.head && git("merge-base", "--is-ancestor", tip, "main").status === 0) return false;
  if (!rec?.number || !rec.repo) return true;
  const r = spawnSync(process.env.RINGMASTER_GH || "gh", ["pr", "view", String(rec.number), "--repo", rec.repo, "--json", "state"], { encoding: "utf8", timeout: 10_000 });
  let state = "";
  try { state = String(JSON.parse(r.stdout).state ?? ""); } catch { return true; }
  if (r.status !== 0 || !state || state === "OPEN") return true;
  try { setPr(item.branch, { state: state.toLowerCase() }); } catch {}
  return false;
}
if (input.stop_hook_active) {
  if (hard.length) {
    process.stdout.write(JSON.stringify({ decision: "block", reason: "PM guard: " + hard.map(h => h[1]).join(" ") }));
    refused(DATA, "pm", "pm", hard.map(h => h[0]));
  }
  process.exit(0);
}
// An /ask turn (the doorbell's frame, T120): the doorbell's guard lets it change nothing, so nothing is sent back for
// (answers, member asks, the board, the queue, looks, alarms, promises). Every latch stays as it was, so each item
// comes up at the next turn's end. The checks there are on the answer's words: one that turns to other news
// ("Separately, …", T198) or miscounts a card's send-backs (T964) is sent back once.
if (askTurn) {
  const said = input.last_assistant_message ?? lastText(input.transcript_path);
  const turn = offTopic(said), miscount = wrongBacks(said);
  const sent = [turn && ["ask-off-topic", `Your answer brings in "${turn}", which the question didn't ask about. Answer only the question; that news goes in its own update on your next turn.`], miscount && ["backs-in-chat", miscount]].filter(Boolean);
  if (sent.length) {
    process.stdout.write(JSON.stringify({ decision: "block", reason: "PM guard: " + sent.map(x => x[1]).join(" ") }));
    refused(DATA, "pm", "pm", sent.map(x => x[0]));
  }
  process.exit(0);
}
const why = [];
// each refusal's rule (T376): one refused event per rule on the metrics log when the PM is sent back (REFUSAL_RULES)
const rules = [];
const refuse = (rule, text) => { why.push(text); rules.push(rule); };
for (const [rule, text] of hard) refuse(rule, text);
{
  // a member's permission prompt (HF6) is its own hook's to act on, not the PM's
  // an answer the doorbell rang (with this text), or holds to act on itself (a routine answer, T85), is the PM's already
  // or the harness's: not asked for here, until it has sat 30 minutes; one it didn't ring comes with its words
  const asks = new Set((readJson(QUEUE, {}).run ?? []).filter(r => r.auto === "permission").map(r => r.id));
  const rung = readJson(`${STATE}/bell-rung.json`, {}) ?? {}, rungAt = readJson(`${STATE}/bell-rung-at.json`, {}) ?? {};
  const pending = {};
  for (const e of [].concat(readJson(`${STATE}/bell-pending.json`, []) ?? [])) for (const [id, t] of e?.act?.answers ?? []) pending[id] = { t, at: e.at };
  const given = readJson(ANSWERS, {}) ?? {};
  const fresh = at => Date.now() - Date.parse(at) < 30 * 60_000;
  // a card in the landing queue (T517, STATE/held-merges.json) on this very answer is the harness's until it lands:
  // clearing it would refuse the queued merge's --expect
  const waiting = {};
  for (const [id, t] of heldAnswers()) (waiting[id] ??= new Set()).add(t);
  // an answer the PM parked while it waits on a check of its own (T286, `ringmaster answer --hold`) is quiet while its
  // words stand; past 2 hours it is raised once more, with the park's reason
  const parkFile = `${STATE}/parked-answers.json`, parked = readJson(parkFile, {}) ?? {};
  const parkedOn = (id, t) => !!parked[id] && String(parked[id].text ?? "").trim() === t;
  const held = (id, t) => (rung[id] === t && fresh(rungAt[id])) || (pending[id]?.t === t && fresh(pending[id].at)) || !!waiting[id]?.has(t) || parkedOn(id, t);
  const left = Object.entries(given).filter(([id, t]) => !asks.has(id) && !held(id, String(t ?? "").trim()));
  const late = Object.entries(given).filter(([id, t]) => !asks.has(id) && parkedOn(id, String(t ?? "").trim()) && !parked[id].raised && !(Date.now() - Date.parse(parked[id].at) < 2 * 3600_000));
  if (late.length) {
    const ago = at => { const m = Math.round((Date.now() - Date.parse(at)) / 60_000); return `${Math.floor(m / 60)}h ${m % 60}m`; };
    refuse("answer-parked-late", `Answers you parked over 2 hours ago: ${late.map(([id, t]) => `${id} "${String(t).trim()}", parked ${ago(parked[id].at)} ago for "${parked[id].why}"`).join("; ")}. Act on each now (ringmaster merge <branch> <id>), or park it again with ringmaster answer --hold <id> "<why>".`);
    for (const [id] of late) parked[id] = { ...parked[id], raised: new Date().toISOString() };
    writeJson(parkFile, parked);
  }
  const cut = t => { const s = String(t ?? "").replace(/\s+/g, " ").trim(); return s.length > 200 ? s.slice(0, 199) + "…" : s; };
  // a release-go answer (on a "Cut <v>" run item, R-cut-<v>) names that item's tag command and then `release tagged`,
  // which takes the item and its answer off Your work (T168: the generic line sent the PM digging in decisions.json)
  const cuts = left.filter(([id]) => /^R-cut-/.test(id)), rest = left.filter(([id]) => !/^R-cut-/.test(id));
  if (rest.length) refuse("answer-waiting", `The designer answered on the board: ${rest.map(([id, t]) => `${id} "${cut(t)}"`).join("; ")}. Act on each, then clear it with ringmaster answer <id>.`);
  for (const [id, t] of cuts) {
    const v = id.slice("R-cut-".length), command = (readJson(QUEUE, {}).run ?? []).find(r => r?.id === id)?.commands?.[0];
    refuse("release-answer", `The designer answered ${id} (Cut ${v}): "${cut(t)}". If it's a go, run its tag command${command ? `:\n${command}\nthen` : ` (${id} isn't on the queue any more to read it from), then`} ringmaster release tagged ${v}, which takes Cut ${v} and its answer off Your work.`);
  }
}
// Members' questions and blockers with no answer yet (core/open-asks.mjs). One the doorbell hasn't rung yet (its bell
// line past the doorbell's offset, under 30 minutes old) rings as its own turn when this one ends: not raised here too
// (T202: one wake per ask; the guard's "asked 0m ago" and the bell's "asks" were the same question twice).
{
  const ringing = new Set(unrung("member").map(b => `${b.who}\t${b.text}`)), agy = agyMembers();
  // an agy member's blocker (T239): its run has ended, so once the PM parks its card or clears its now, it is dealt with
  const people = readJson(BOARD, {}).people ?? [];
  const person = (who) => people.find(p => String(p.who).split(" ")[0] === who);
  const settled = (a) => a.kind === "blocked" && agy.has(a.who) && (!person(a.who)?.now || person(a.who)?.park);
  const asks = openAsks({ inbox: INBOX, board: BOARD }).filter(a => !ringing.has(`${a.who}\t${a.text}`) && !settled(a));
  const open = asks.map(a => a.kind === "blocked" ? `${a.who} is blocked (${a.age}m ago): "${a.text}"` : `${a.who} asked ${a.age}m ago: "${a.text}"`);
  // the reply alone reaches each (T965 refuses a second copy by SendMessage; T1036), or resumes an agy or Codex run (T239)
  if (open.length) refuse("member-ask", `${open.join("; ")}. Answer each with ringmaster reply <member> "<answer>" (it says if anything more is needed).`);
}
/**
 * The board's age (T293, PM review v0.21.0: it fired at 313 min after a quiet night). Time when nothing was running
 * doesn't count: no member with a now, no answer on the board for the PM to act on, no member's ask or blocker open
 * (review 1), no member whose Claude the registry shows running (review 1), no queued card waiting untaken
 * (`unheld`: one with no hold; a held card waits on something else). While quiet, the board isn't stale; the first turn
 * end that sees work again starts the clock (STATE/board-quiet.json), and the age is from then or the board's update,
 * whichever is later. team-status.json is git-ignored: nothing to commit.
 */
function staleBoard(unheld) {
  let b;
  try { b = JSON.parse(fs.readFileSync(BOARD, "utf8")); } catch { return; }
  const file = `${STATE}/board-quiet.json`, mark = readJson(file, {}) ?? {};
  const running = unheld || (b.people ?? []).some(p => String(p?.now ?? "").trim()) || Object.keys(readJson(ANSWERS, {}) ?? {}).length > 0
    || openAsks({ inbox: INBOX, board: BOARD }).length > 0 || liveMember();
  if (!running) { if (!mark.quiet) writeJson(file, { quiet: new Date().toISOString() }); return; }
  let since = Date.parse(mark.busySince ?? "") || 0;
  if (mark.quiet) { since = Date.now(); writeJson(file, { busySince: new Date(since).toISOString() }); }
  const updated = Date.parse(b.updated) || 0, age = (Date.now() - Math.max(updated, since)) / 60000;
  if (age <= 15) return;
  const real = Math.round((Date.now() - updated) / 60000), counted = since > updated ? ` (${Math.round(age)} min of it with work running)` : "";
  // T363: members' lines are their commits' (T86) and merges add to done, so what goes stale is the PM's own line: the
  // harness refreshes it (pm-line.mjs) instead of sending the PM back. Only a member whose Claude runs with no now (and
  // no park) is something the harness can't word: that still sends the PM back, naming it.
  const unworded = silentMembers(b);
  if (unworded.length) {
    refuse("board-stale", `The board (${rel(BOARD)}) was last updated ${real} min ago${counted}, and ${unworded.join(", ")} ${unworded.length === 1 ? "has" : "have"} a Claude running with no now on it: set ${unworded.length === 1 ? "its" : "each one's"} now from its real files and commits (ringmaster status '{"<name>":"<now>"}'), or park it.`);
    return;
  }
  refreshBoard();
}
/** The members the registry shows with a Claude running whose board row has no now and no park (T363). */
function silentMembers(b) {
  const row = (name) => (b.people ?? []).find(p => String(p?.who ?? "").split(" ")[0] === name);
  try {
    return [...new Set(entries().filter(e => ours(e.name, e.tree) && probe(e).claude).map(e => e.name))]
      .filter(name => { const p = row(name); return !String(p?.now ?? "").trim() && !p?.park; });
  } catch { return []; }
}
/** Writes the PM's refreshed line (its own words with a new since, or the plain line) and stamps the board (T363). */
function refreshBoard() {
  let b;
  try { b = readBoardFile(); } catch { return; }
  b.people = Array.isArray(b.people) ? b.people : [];
  const { text } = refreshPmLine({ board: b, queue: readJson(QUEUE, {}) ?? {}, answers: readJson(ANSWERS, {}) ?? {}, next: readJson(NEXT, []) ?? [], taken: readJson(TAKEN, []) ?? [] });
  let pm = b.people.find(p => String(p?.who ?? "").split(" ")[0] === "PM");
  if (!pm) b.people.unshift(pm = { who: "PM" });
  const t = new Date().toISOString();
  pm.now = text;
  pm.since = t;
  writeBoardFile(b, t);
}
/** T293 review 1: a member the team registry (STATE/sessions.json) shows with a Claude running, in a slot or its own
 *  window: it may be working with no now on the board. Probed only when nothing else says work is running. */
function liveMember() {
  try { return entries().some(e => ours(e.name, e.tree) && probe(e).claude); } catch { return false; }
}
// The queue (D275, no cap): a card in next.json is waiting until it's taken; one with no hold has no reason to wait.
{
  // the automatic holds (T104: Touches overlaps, the H line; T603: no free member) brought up to date first, so they
  // count as held: a ready card past the free members' count waits "no free member", and queued-no-reason leaves it be
  const list = refreshNext(writeJson);
  const waiting = (Array.isArray(list) ? list : []).filter(x => !x.hold);
  // a card whose own bell line hasn't reached the PM is left to the bell (T1054: named here first, the designer was
  // answered twice about it); the next stop asks. The counts below still count it as waiting. Not one whose bell is
  // still unread and that is held or classified by now: the doorbell drops that bell as it reads it (handled,
  // doorbell/hooks/bell.ts, tests the same two), so it is asked here. A bell read this turn passed that test already: it rings
  const ringing = new Map(unrung("next").filter(b => b.id).map(b => [b.id, b]));
  const told = x => { const b = ringing.get(x.id); return !b || (!b.read && (!!x.hold || (!!x.category && x.categoryBy !== "board" && !(b.study && x.category === "research")))); };
  // every queued card gets its category for the metrics (T213): the PM classifies it, the board can't
  const unclassed = (Array.isArray(list) ? list : []).filter(x => !x.category && told(x)), unheld = waiting.filter(told);
  if (unclassed.length) refuse("no-category", `${unclassed.length} queued card${unclassed.length === 1 ? " has" : "s have"} no category: ${unclassed.map(x => x.id ?? JSON.stringify(x.text)).join(", ")}. Classify each: ringmaster next category <id> <${namesOf(readCategories(DATA))}>.`);
  if (unheld.length) refuse("queued-no-reason", `${unheld.length} queued card${unheld.length === 1 ? " is" : "s are"} waiting with no reason: ${unheld.map(x => x.id ?? JSON.stringify(x.text)).join(", ")}. Start each one that doesn't conflict with running work (ringmaster next take <id>), or hold it: ringmaster next hold <id> "<reason>".`);
  // a hold's links match its words (T116): a known card its reason names that --after doesn't list. Not one that waits for
  // the designer (T929: being sorted, or for their answer): every command these checks name is refused on it
  const held = (Array.isArray(list) ? list : []).filter(x => x.hold && !x.hold.auto && !isCapacityHold(x.hold) && !designerHold(projectPaths(PROJECT), x));
  const known = held.length ? knownCodes({ list }) : new Set();
  const drift = held.map(x => ({ x, codes: holdDrift(x.hold, known, x.id) })).filter(d => d.codes.length);
  if (drift.length) refuse("hold-drift", `A hold's reason names cards its --after doesn't list: ${drift.map(({ x, codes }) => `${x.id ?? JSON.stringify(x.text)} names ${codes.join(", ")}`).join("; ")}. Re-hold each with them linked, so the board shows their state: ringmaster next hold <id> "<reason>" --after <ids>.`);
  // a hold that outlived its blocker (T435, another project's T262 fix 3): every --after card is done, and the card is neither
  // taken nor held again with new words since. Asked once per hold (T887: it came at every stop, and again as its blocker
  // merged), so again only once the hold changes; `ringmaster next` keeps showing it. Nothing starts it itself (D-T116).
  // An H card waits for the harness line's room, or its take would be refused (startableHolds). An automatic hold on
  // shared files is asked about the same way once its cards are done (T1038)
  // quiet while no member is left to start one (T603, D-effq D): every free one goes to a card with no hold, which
  // queued-no-reason asks for already; the ready card waits as a capacity-held one would. No more are named than there are
  // members left, and only those count as asked: the next is asked about once one is free for it. One asked about already
  // keeps its member, so the next is never named for the same one (T1038)
  const left = () => Math.max(0, freeMembers().free.length - waiting.length);
  const asked = readJson(`${STATE}/${READY_RUNG}`, {}) ?? {}, unasked = (x) => !x.id || asked[x.id] !== holdKey(x.hold);
  const waits = [...held.filter(x => x.hold.after?.length), ...(Array.isArray(list) ? list : []).filter(x => x.hold?.auto?.base)];
  const free = waits.some(unasked) ? left() : 0;
  const ready = free ? startableHolds(list, holdFacts()).slice(0, free).filter(r => unasked(r.item)) : [];
  if (ready.length) writeJson(`${STATE}/${READY_RUNG}`, Object.fromEntries([...list.filter(x => x.id && rungHold(x) && asked[x.id] === holdKey(rungHold(x))), ...ready.map(r => r.item)].filter(x => x.id).map(x => [x.id, holdKey(rungHold(x))])));
  if (ready.length) refuse("hold-ready", `${ready.length === 1 ? "A held card is" : "Held cards are"} ready, their blockers done: ${ready.map(r => `${r.id ?? JSON.stringify(r.item.text)} (${r.blockers.map(blockerWords).join("; ")}): ${startWords(r)}`).join("; ")}. Start each now, or hold it again with a new reason if it must still wait: ${ready.some(r => r.item.hold.merged) && !ready.every(r => r.item.hold.merged) ? `ringmaster next hold <id> "<reason>" --after <ids> (add --merged on ${ready.filter(r => r.item.hold.merged).map(r => r.id).join(", ")}, as now)` : `ringmaster next hold <id> "<reason>" --after <ids>${ready.every(r => r.item.hold.merged) ? " --merged" : ""}`}.`);
  // no idle member beside a startable card (T515): while a pool member sits idle, a hold must name the card whose code
  // it needs (--after); "step 3 of 5" or "after the look" isn't one. A --merged hold whose blockers are all done stacks
  // on their branches and starts instead of waiting for the merge. The automatic holds (Touches overlap, one H card) stand.
  const idle = idleMembers();
  if (idle.length && held.length) {
    // a hold on the designer or a release (its reason names a decide or look, "D-T501base", or a version, "v0.38.0")
    // waits on what no member can speed: it stands
    // so does one the harness line has no room for, or whose file a running card touches (T905, limitOf): its take would be
    // refused, or two members would edit one file
    const facts = holdFacts(), limit = limitOf(facts);
    const outside = (x) => outsideReason(x.hold.reason) || limit(x);
    const loose = held.filter(x => !x.hold.after?.length && !outside(x));
    // a --merged hold whose reason names a decide or version (T515 round 2): it waits on that too, so it stands as well
    const merged = held.filter(x => x.hold.merged && x.hold.after?.length && !outside(x));
    const stack = merged.length ? readyHolds(merged.map(x => ({ ...x, hold: { ...x.hold, merged: false } })), facts) : [];
    const name = (x) => x.id ?? JSON.stringify(x.text);
    const words = [...loose.map(x => `${name(x)} ("${String(x.hold.reason ?? "").slice(0, 80)}": no --after)`), ...stack.map(r => `${name(r.item)} (waits for ${r.blockers.map(blockerWords).join("; ")} to merge: stack it)`)];
    if (words.length) refuse("idle-beside-held", `${idle.join(", ")} ${idle.length === 1 ? "is" : "are"} idle while ${words.length === 1 ? "a held card names" : "held cards name"} no code it waits for: ${words.join("; ")}. Start each now (ringmaster next take <id>; stacked on its blocker's branch with ringmaster team … --base <branch>), or, if it needs another card's code, hold it on that card: ringmaster next hold <id> "<reason>" --after <ids>.`);
  }
  staleBoard(waiting.length > 0);
}
/** The pool members idle on the board (T515): a row with no now and no park. A pool name with no row isn't counted:
 *  the team hasn't opened it. */
function idleMembers() {
  try {
    const names = new Set(poolNames(poolSize(poolSource(), () => {})));
    const rows = (readJson(BOARD, {}).people ?? []).filter(p => names.has(String(p?.who ?? "").split(" ")[0]));
    return [...new Set(rows.filter(p => !String(p?.now ?? "").trim() && !p?.park).map(p => String(p.who).split(" ")[0]))];
  } catch { return []; }
}
// The look gate: no look on the board that wasn't checked against its target at its branch's head.
// A look answered a bare Good whose card waits in the landing queue on that answer (T544) is past the gate while it only
// reads stale: a landing send-back moves the branch past the look's head, and re-adding it (same id) is refused while
// removing it would drop the approval the queued merge reads (D-T548what). Any other reason, or an unanswered look,
// still gets the gate (looks.mjs gateFailures, the board's rule too, T597).
// Nor does the PM get sent back over a look with nothing left to do about it (T980): one whose answer they parked, while
// that answer stands (the answers check above raises it again past 2 hours), or one a newer look re-looks. L-T958 was
// both, and was named every turn while answer, withdraw and merge each refused it.
{
  const queue = readJson(QUEUE, {}) ?? {}, bad = gateFailures(queue);
  const looks = [].concat(queue.look ?? []), given = readJson(ANSWERS, {}) ?? {}, parked = readJson(`${STATE}/parked-answers.json`, {}) ?? {};
  const held = id => { const t = String(given[id] ?? "").trim(); return !!t && String(parked[id]?.text ?? "").trim() === t; };
  // the re-look is of this look as it stands: the same branch, from the commit this one was checked at (withdraw.mjs, T969)
  const replaced = id => { const l = looks.find(x => x.id === id); return !!l?.verifiedAt && looks.some(n => n.id !== id && n.relook?.of === id && n.branch === l.branch && n.relook.base === l.verifiedAt); };
  const ids = Object.keys(bad).filter(id => !held(id) && !replaced(id));
  if (ids.length) refuse("look-gate", `Looks that fail the gate (the board hides them): ${ids.map(id => `${id} (${bad[id]})`).join("; ")}. Open each link, compare it with its target, take a fresh screenshot and re-add it with ringmaster looks add, or remove it.`);
}

// The doorbell (a mod, loaded once per session) runs an older harness version: said once per session, at a turn end,
// whatever the version (T120: once per session and version, it came back as the versions moved). Not again when
// current moves on (every merge makes a new version): a restart is what fixes it, and that is a new session.
{
  const d = doorbellStatus(STATE);
  const latch = `${STATE}/doorbell-told.json`;
  const key = String(input.session_id ?? "");
  const was = readJson(latch, {});
  const told = Array.isArray(was.told) ? was.told : [];
  if (d.behind && !told.includes(key)) {
    writeJson(latch, { told: [...told, key].slice(-20) });
    refuse("doorbell-behind", `Your doorbell runs an older harness version (${d.version}; current is ${d.current}): restart the PM when convenient (ringmaster pm --continue) so the board's wake-ups and compaction are the current ones. Nothing is broken meanwhile.`);
  }
}

// The project's own checks (config `extraGuards`).
for (const g of CONFIG.extraGuards ?? []) {
  const script = path.resolve(PROJECT, g);
  const options = { cwd: PROJECT, input: JSON.stringify(input), encoding: "utf8", timeout: 30_000 };
  // Codex hooks run on the host. Resolve the sandbox policy from the installed
  // harness, then enter the project only inside the read-only sandbox.
  const r = process.env.RINGMASTER_CODEX_STOP === "1"
    ? spawnSync(process.env.CODEX_BIN || "codex", [
      "sandbox", "-P", ":read-only", "-C", path.dirname(fileURLToPath(import.meta.url)),
      "--", "/bin/sh", "-c", 'cd "$1" && shift && exec "$@"', "guard", PROJECT, process.execPath, script,
    ], { ...options, cwd: path.dirname(fileURLToPath(import.meta.url)), timeout: 10_000, killSignal: "SIGKILL" })
    : spawnSync(process.execPath, [script], options);
  if (r.status !== 0 && (process.env.RINGMASTER_CODEX_STOP === "1" || !r.stdout)) { refuse("project-guard", `The project's guard ${g} failed: ${(r.stderr || r.error?.message || "no output").trim().split("\n")[0]}`); continue; }
  for (const line of (r.stdout ?? "").split("\n").map(l => l.trim()).filter(Boolean)) refuse("project-guard", line);
}

// The watchdog's alarms: each run item in watch.json is raised to the PM once, so it hears of a stalled
// agent before the designer does. An alarm that clears and comes back is raised again. Not the PM's own prompt alarm
// (W-pm-prompt, T171): a PM that reaches its Stop is past that prompt, and the alarm is the designer's.
// The machine's own two (T1080: /tmp's rang six times in an afternoon) stay quiet when they come back within QUIET_HOURS
// of their last telling, unless their measure is clearly worse than it was then: /tmp's percentage past the next 5-point
// band (pastBand, as its Not now has it) or at 95% and more, where no band is left to pass, the laptop's 5-minute load a quarter higher. A measure or a record that can't
// be read raises it. watch-told.json: { id: { at, measure, up } }, `up` once told in the spell that's on; before T1080
// it was the list of the ids told.
{
  const QUIET_HOURS = 3;
  const MACHINE_ALARMS = {
    "W-tmp": { measure: r => r.level, worse: (level, from) => level >= 95 || pastBand(level, from) },
    [LOAD_ID]: { measure: () => readJson(`${STATE}/laptop-load.json`, {})?.load5, worse: (load, from) => load >= from * 1.25 },
  };
  const runs = (readJson(WATCH, {}).runs ?? []).filter(r => r.id !== "W-pm-prompt");
  const latch = `${STATE}/watch-told.json`;
  const saved = readJson(latch, {});
  const told = Array.isArray(saved) ? Object.fromEntries(saved.map(id => [id, { up: true }])) : saved && typeof saved === "object" ? saved : {};
  const now = Date.now(), recent = (t) => { const age = now - Date.parse(t?.at); return age >= 0 && age < QUIET_HOURS * 3_600_000; };
  const next = {}, fresh = [];
  for (const r of runs) {
    const was = told[r.id], machine = MACHINE_ALARMS[r.id], measure = machine?.measure(r);
    const quiet = machine && recent(was) && Number.isFinite(measure) && Number.isFinite(was.measure) && !machine.worse(measure, was.measure);
    if (was?.up || quiet) next[r.id] = was;
    else { fresh.push(r); next[r.id] = { at: new Date(now).toISOString(), ...(Number.isFinite(measure) ? { measure } : {}), up: true }; }
  }
  // one that cleared is forgotten, but for a machine's told lately: its next spell is measured against that telling
  for (const [id, was] of Object.entries(told)) if (!(id in next) && MACHINE_ALARMS[id] && recent(was)) next[id] = { ...was, up: false };
  if (fresh.length) refuse("watch-alarm", `The watchdog flags: ${fresh.map(r => r.title).join("; ")}. Check each now and say what you found on the board; the designer sees it there too.`);
  if (JSON.stringify(next) !== JSON.stringify(saved)) writeJson(latch, next);
}

// The context cap: the context the PM's last reply was given (input + cache read + cache creation, from the
// transcript the hook names). Each threshold nudges once per session; each one also puts a warning in Your work (core/context-warning.mjs),
// since only the designer can restart the PM (Restart PM on the board, T50); it goes when the session is a new one or the context is back under the first cap. The caps live in core/settings/context-limits.json beside the thresholds the
// doorbell compacts the PM at (120k at a finishing point, D-PMctx, then its floor + 80k; from 170k anyway, T142).
const CAPS = JSON.parse(fs.readFileSync(new URL("./settings/context-limits.json", import.meta.url), "utf8")).caps;
/** The second cap is the ring's red (T63), where the board offers Restart PM. */
const RED = CAPS[CAPS.length - 1];
const used = lastContext(input.transcript_path);
const crossed = CAPS.filter(c => used > c);
if (input.session_id) clearContextWarning(STATE, input.session_id, crossed.length > 0);
if (crossed.length && input.session_id) {
  const latch = `${STATE}/context-${input.session_id}.json`;
  const told = readJson(latch, []);
  const cap = crossed[crossed.length - 1];
  const red = cap >= RED;
  // T101: at red the PM can't put it off. Every stop sends it back to update its handoff until the handoff is newer than
  // the moment red was crossed, and the card goes up again each time, with no Not now.
  const redFile = `${STATE}/context-red-${input.session_id}.json`;
  if (red && !readJson(redFile, null)?.at) writeJson(redFile, { at: new Date().toISOString() });
  const redAt = red ? Date.parse(readJson(redFile, {}).at) : 0;
  const handoffAt = (() => { try { return fs.statSync(HANDOFF).mtimeMs; } catch { return 0; } })();
  const stale = red && !(handoffAt > redAt);
  if (!told.includes(cap) || stale) {
    if (!told.includes(cap)) writeJson(latch, [...told, cap]);
    // D255: the harness never suggests /clear, to the PM or on the board; the designer restarts it from the board (T50)
    refuse("context-cap", `Context over ${cap / 1000}k (${Math.round(used / 1000)}k): bring ${rel(HANDOFF)} up to date now. ${red ? "The board offers the designer Restart PM" : `From ${RED / 1000}k the board offers the designer Restart PM`}, which starts you fresh from it.${red ? " Do it in this turn: no merge or other work waits for it, and you're sent back at every stop until it's done." : ""}`);
  }
  if (!told.includes(cap) || red) {
    setContextWarning(STATE, input.session_id, {
      id: "W-pm-context",
      title: `PM context over ${cap / 1000}k`,
      // Restart PM shows from red (the second cap) only (T150): the first cap's words say when it comes
      what: red
        ? `The PM's context is over ${cap / 1000}k tokens, which makes every turn slow and costly. Press Restart PM in the PM's vitals at the top of the board: the PM brings its handoff (${rel(HANDOFF)}) up to date and a fresh conversation starts from it.`
        : `The PM's context is over ${cap / 1000}k tokens, which makes every turn slower and costlier. At ${RED / 1000}k the ring turns red and Restart PM appears in the PM's vitals at the top of the board: the PM brings its handoff (${rel(HANDOFF)}) up to date and a fresh conversation starts from it.`,
      note: red ? "/compact instead keeps this conversation, with a summary in place of its history. There's no Not now at red: it stays until the PM is restarted or compacted." : "/compact instead keeps this conversation, with a summary in place of its history.",
      commands: ["/compact"],
      context: used,
      ...(red ? { dismiss: false } : {}),
    });
  }
}

// The promise check: a promise about future behaviour is only kept if it becomes a mechanism. When the PM's last
// message says "from now on", "going forward" or "I should have", it is sent back once to make it a hook or a rule
// in this turn, or take it back.
{
  const said = input.last_assistant_message ?? lastText(input.transcript_path);
  const m = /\b(from now on|going forward|i should have)\b/i.exec(said);
  if (m) refuse("promise", `You wrote "${m[1]}". A promise isn't kept by remembering it: turn it into a hook or script, or a line in the project's rules, in this turn; or say plainly that you're dropping it.`);
  // The ask check (T101): a question for the designer left in chat is lost there; it goes on the queue. A last message
  // with an ask phrase in its own words (not quoted), in a turn that added no decide or run item, is sent back once to
  // file it or drop it. (An /ask turn never gets here: nothing can be filed there, and the frame asks for a one-line offer.)
  const ask = askPhrase(said);
  if (ask && !filedThisTurn(turnCalls(input.transcript_path))) refuse("ask-in-chat", `You wrote "${ask}": an ask left in chat is lost there. Put it on the queue in this turn (ringmaster ask '<json>' for a decide, a run item for something the designer runs), or drop the ask from your message.`);
  const miscount = wrongBacks(said);
  if (miscount) refuse("backs-in-chat", miscount);
}

if (why.length) {
  process.stdout.write(JSON.stringify({ decision: "block", reason: "PM guard: " + why.join(" ") }));
  refused(DATA, "pm", "pm", rules);
}

/** The members whose last run is headless, on Antigravity or Codex (sessions.json's `last`, T235, T645): read here, not through sessions.mjs, which this hook needn't load. */
function agyMembers() {
  const last = readJson(STATE + "/sessions.json", {}).last ?? {};
  return new Set(Object.keys(last).filter(k => ["agy", "codex"].includes(last[k]?.agent)));
}
/** The bell lines of `kind` ("member": an ask; "next": a queued card, T1054) the PM hasn't been given: those the doorbell
 *  hasn't read yet, or read during this turn (marked `read`), written in the last 30 minutes. None unless doorbellStatus has the doorbell
 *  up (loaded, and not behind: an old release's may have gone deaf, T124), nor while it has no offset: a dead doorbell
 *  never hides a member's question or blocker, or a card, the guard raises it itself. */
function unrung(kind) {
  const out = [];
  const d = doorbellStatus(STATE);
  if (!d.version || d.behind) return out;
  const offset = Number(readJson(`${STATE}/bell-offset.json`, {})?.offset);
  if (!Number.isFinite(offset) || offset < 0) return out;
  let buf;
  try { buf = fs.readFileSync(bellFile(projectPaths(PROJECT))); } catch { return out; }
  // an offset past the file's end (a fresh file) reads from the start, as the doorbell does
  const from = offset > buf.length ? 0 : offset;
  const fresh = b => b?.kind === kind && Date.now() - Date.parse(b.at) < 30 * 60_000;
  for (const line of buf.subarray(from).toString("utf8").split("\n")) {
    let b;
    try { b = JSON.parse(line); } catch { continue; }
    if (fresh(b)) out.push(b);
  }
  // T221: one the doorbell read during this turn is rung too: its prompt waits for this turn to end (a plugin's prompt
  // runs as a turn of its own once the session is idle), so the guard raising it was the same ask twice (eng2's T205
  // ask, 03:39:33 by the guard and 03:39:39 by the bell). Read back 64 KiB before the offset.
  const start = turnStart(input.transcript_path);
  if (start) for (const line of buf.subarray(Math.max(0, from - 65536), from).toString("utf8").split("\n")) {
    let b;
    try { b = JSON.parse(line); } catch { continue; }
    if (fresh(b) && Date.parse(b.at) >= start) out.push({ ...b, read: true });
  }
  return out;
}
