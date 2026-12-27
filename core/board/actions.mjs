// What the designer does on the board (core/types.d.ts, BoardAction): each action writes its file atomically (queue-lib),
// then appends the Bell line the doorbell wakes the PM with. Answer changes share a lock with the CLI.
import { randomUUID } from "node:crypto";
import { withAnswerLock } from "../answer-lock.mjs";
import fs from "node:fs";
import path from "node:path";
import { HARNESS, MACHINE_FILE, badName, projectPaths, stateFor } from "../paths.mjs";
import { QueueBusy, appendState, copyState, localIso, readJson, runKey, stateFile, updateJson, withQueueLock, writeJson, writeState } from "../queue-lib.mjs";
import { numberAll } from "./ids.mjs";
import { SORTING, actionOf, pressedOption, sortedText, workerOf } from "./options.mjs";
import { replacedBy, touchLines } from "./press-touch.mjs";
import { confirmLines, decideCard } from "./press-open.mjs";
import { addPress, namesOf, pressKeys, questionHash, taskFrom } from "../press-sign.mjs";
import { categoryNamed, guessCategory, readCategories } from "../categories.mjs";
import { actedOn, addFollowUp, addMake, dismissKeeps, pendingMakes, addQuestion, addSummary, broughtBack, broughtLine, conclude, decidesOf, ideasFile, marksOf, removeSide, saveMark, setChatModel, sideAsk, sideTurn, startSide, questionsFor, brainstormClose, markSettled, settleOption, studyAsk, brainstormPick, byId, raiseJobLimit, saveConceptDraft, startReview, ideaRefusal, MAX_QUESTION, questionArchive, questionDismiss, questionDone, questionRead, questionUnarchive, rootId } from "./questions.mjs";
import { contextRuns } from "../context-warning.mjs";
import { doorbellStatus } from "../doorbell-check.mjs";
import { openAsks } from "../open-asks.mjs";
import { WINDOW_UP, askRestart, forceRestart, forceStopped, pmFile, pmProcess, readRestart, realWorld, restartRunning, startWindow } from "../pm-restart.mjs";
import { proc } from "../proc.mjs";
import { augmentedPath, detectHarnesses, featureDefault, pmConfigOf, savePmConfig, saveWorkerHarness, shownRev, workerHarnessOf } from "../pm-config.mjs";
import { pmSession, pmVitals } from "./pm.mjs";
import { POOL_MAX, POOL_MIN } from "../pool.mjs";
import { askedFor, askPrep, cutRun, deployOf, goPlan, hasTag, holdPlan, macCheck, markDeploy, placedLines, planFile, readAsked, readPlan, releaseState, releasesFor, releaseWarning, SOFT, vname } from "../release.mjs";
import { MAC_FILE } from "../publish.mjs";
import { completedFor, gitFor } from "./completed.mjs";
import { recordWithdrawal, withdraw } from "../withdraw.mjs";
import { chatOf, runsOf, isLive, startWork, stopFor, stopWork } from "../discovery.mjs";
import { saveIdea, writeGuide } from "../idea-folder.mjs";
import { CHANGES, CHAT_MODELS, UNSURE, WORDING, askerOn, attachmentLines, dropSession, startAsker, withLock as withAskerLock } from "../asker.mjs";
import { askWording, landRules, passageAt, passageText, pressDigest, questionDigest, typedOf } from "../knowledge-docs.mjs";
import { askedAfter, ideasOf, isAsked, namesIdea, parkRefusal } from "./ideas.mjs";
import { guideText, newestGuide, withoutGuide } from "./guide.mjs";
import { VERDICTS, adoptMark, dropVerdict, giveTitle, giveVerdict, keepLine, lifted, ownWords, shelvedOf, unkeepLine } from "./idea-extras.mjs";
import { idsOn, joinsOf, topOf } from "./idea-joins.mjs";
import { joinIdeas, lastJoin, planJoin, splitIdeas } from "./idea-join.mjs";
import { codeOf, offBoard } from "../answer.mjs";
import { summaryOf, summaryText } from "../idea-summary.mjs";
import { doneWord } from "./park-rule.mjs";
import { sweepDrops } from "./idea-delete.mjs";
import { DROP_ASKS, DROP_ON_BOARD, checkDrop, dropping, dropsOf, keepAfter, startDrop } from "./idea-drop.mjs";
import { CARD_ID, MAX_MESSAGE, cardJob, cardRead, onBoard, send } from "../card-chat.mjs";
import { runReply, sendNote, stopMember, wakeNotes } from "../card-note.mjs";
import { archiveStudy, previewUrl, readArchived, readOutcomes, restoreStudy, studyDecided, studyRound } from "../previews.mjs";
import { readState, studiesOf } from "./state.mjs";
import { cardCode } from "./progress.mjs";
import { act as feedbackAct, actionIn, cardPress, isHeld, refused, reportOf } from "./feedback.mjs";
import { featureOf, lineWords, needsWork, readLedger, record, supersede, writeLedger } from "../ledger.mjs";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { append, incident } from "../metrics-events.mjs";
import { stampOf } from "../merge-heads.mjs";

/** The bell lines' format version (core/types.d.ts, Bell). Fields are only ever added; a removal or rename bumps it. */
export const BELL_VERSION = 1;
/** Where a project's bell lines go: its data folder once it is registered (its PM runs `ringmaster pm`, with the
 *  doorbell); before that (a switch-over's step 3, the PM still on its old harness) the project's state folder, so no
 *  untracked file appears in its checkout and nothing rings. Read fresh, so registering takes effect at once. */
export const bellFile = (p) => (registered(p) ? p.bell : `${stateFor(p.name)}/bell.jsonl`);
const registered = (p) => (readJson(MACHINE_FILE, {}).projects ?? []).some(r => path.resolve(r) === path.resolve(p.project));
/** The lines about a queued or To do card: each names the project's folder, since unregistered projects of one folder name
 *  share a state folder's bell, and their cards share numbers (T896, `ringmaster next unqueue`). */
const CARD_LINES = new Set(["next", "start", "cancel", "edit", "nudge"]);
/** Appends bell lines in one write, so the doorbell reads them in one poll and rings once with them all. */
export function bell(p, ...lines) {
  const at = new Date().toISOString();
  const text = lines.map(line => JSON.stringify({ v: BELL_VERSION, at, ...(CARD_LINES.has(line.kind) ? { project: path.resolve(p.project) } : {}), ...line }) + "\n").join("");
  if (!registered(p)) return appendState(stateFor(p.name), "bell.jsonl", text); // never through a link (T932)
  fs.mkdirSync(path.dirname(p.bell), { recursive: true });
  fs.appendFileSync(p.bell, text);
}
/** What the page hears of a failure `e` (T945): a sentence of ours (an Error we threw, or a string) as it is. Else
 *  `said`, with the system's error code when it has one, and the detail goes to the board's log: a file system's error,
 *  a failed command's and a crash's can name whole paths, accounts and temporary files. So can a sentence of ours, so one
 *  with a whole path in it goes the same way. */
export function pageWords(e, said, log = console.error) {
  const text = String(e instanceof Error ? e.message : e ?? "");
  const ours = !(e instanceof Error) || (e.name === "Error" && e.code === undefined && e.status === undefined);
  if (ours && !WHOLE_PATH.test(text)) return text;
  log(`board: ${said}: ${logLine(text)}`);
  if (LINK_OUT.test(text)) return `${said}: a state file is a link that leads outside its folder, and the board's log says which`;
  return `${said}${/^E[A-Z0-9]{2,15}$/.test(e?.code) ? ` (${e.code})` : ""}: the board's log says why`;
}
// from the root, however short or spaced, or a Windows one; not a web address's slashes, nor and/or's
const WHOLE_PATH = /file:\/\/|(?<![\w./~-])\/(?![/\s])|(?<!\w)[a-z]:[\\/](?!\/)|\\\\\w/i;
const LINK_OUT = / is a link that leads outside the state folder$/; // stateFile's (queue-lib.mjs)
/** `text` as one line of the log, with no terminal codes. */
const logLine = (text) => text.replace(/[\s\x00-\x1f\x7f-\x9f]+/g, " ").slice(0, 2000);
/** badName's words for the page: not where the project is, nor a name that is a path itself. */
const badNameSaid = (root, name = projectPaths(root).name) => (badName(root, name)
  ? `${WHOLE_PATH.test(name) ? "A path" : JSON.stringify(name)} can't be the project's name: a name is one folder's, with no slash. Give it another "name" in its .ringmaster/config.json` : "");
/** `ringmaster reply` for the card chat: when it fails, the first line of what it says itself goes to the page: whether the
 *  notes were recorded, so they aren't sent twice. The lines under it (another command's output, how to go on by hand), a
 *  crash, and a first line with a whole path go only to the board's log (T945). */
export const replyFor = (p, run = runReply, log = console.error) => (args) => {
  const r = run(p, args);
  if (r.ok) return r;
  const first = r.out.split("\n")[0].trim(), says = /^(ringmaster reply|Recorded in)\b/.test(first) && !WHOLE_PATH.test(first);
  if (says && first === r.out) return r;
  log(`board: ringmaster reply failed: ${logLine(r.out)}`);
  return { ...r, out: !says ? "the board's log says why" : first.endsWith(":") ? `${first} the board's log has the rest` : `${first} (the board's log has the rest)` };
};
/** Why no action can be applied to the project (T932), or "": a name stateFor refuses, or a state file an action writes
 *  after its others that is a link leading outside, so it would stop with half of it done. Changes nothing. */
function stateRefusal(root) {
  const bad = badNameSaid(root);
  if (bad) return `${bad}. Nothing was done`;
  const p = projectPaths(root), state = stateFor(p.name);
  try { for (const f of ["bell-cleared.json", "parked-answers.json", "pm-restart.json", "release-prep.json", "mac-runs.json", ...(registered(p) ? [] : ["bell.jsonl"])]) stateFile(state, f); }
  catch (e) { return `${pageWords(e, "the board can't use its state folder")}, so nothing was done. Put that right, then try again`; }
  return "";
}
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
export const AGY_EFFORTS = ["low", "medium", "high", "xhigh"];
/** Codex's efforts (T645): no Max. */
export const CODEX_EFFORTS = ["low", "medium", "high", "xhigh"];
/** Codex's models by label (T645): the Astra model in ~/.codex/config.toml. */
export const CODEX_MODEL_LABEL = { "gpt-6.3-astra": "Astra 6.3" };
const AGENTS = ["claude", "agy", "codex"];
const CLAUDE_MODEL_RE = /^(opus|sonnet|haiku|fable|claude-)/i;
const MODEL_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/i;

/** A Fable model id ("fable", "claude-fable-5-2"): only the designer's pick on the board chooses one (T562, D-T562fable). */
export const isFable = (m) => typeof m === "string" && /^(claude-)?fable/i.test(m.trim());
export const FABLE_ON_BOARD = "Fable is picked on the board only (the designer's New task model picker, D-T562fable): leave the model out (members open on Opus) or name another";
/** An option naming its worker (T782) pressed without the board page's key: the worker is the designer's press. */
export const OPTION_WORKER_ON_BOARD = "An option's worker is the designer's pick: the designer presses it on the board";
/** A task with another model posted without the board page's key (T566): the board's task is the designer's New task. */
export const MODEL_ON_BOARD = "A task's model on the board is the designer's New task pick (D-T562fable): leave the model out, or queue it with ringmaster next add \"<text>\" --model opus|sonnet|haiku";
/** Two ideas joined, and a chat renamed, without the board page's key (T1031). */
export const JOIN_ON_BOARD = "Only the designer joins ideas on the board: the PM uses ringmaster idea join, when the designer asked";
export const RENAME_ON_BOARD = "A chat's title is the designer's to change, in its \"…\" menu on the board";
/** An idea's model (T900) set without the board page's key: it pays for the replies, Fable among them (T562). */
export const IDEA_MODEL_ON_BOARD = "An idea's model is the designer's pick, in its chat on the board";

/** Validates and normalizes an optional { agent, model, effort } pick (T408, T414).
 *  Returns `{ agent?, model?, effort? }` (explicit `claude`, `agy` and `codex` preserved; omitted = default) or `{ error }`.
 *  A Fable model is refused unless `designer` says the pick is the designer's own, on the board (T562). */
export function parsePick({ agent: rawAgent, model: rawModel, effort: rawEffort } = {}, { designer = false } = {}) {
  const agent = rawAgent === undefined || rawAgent === "" ? undefined : AGENTS.includes(rawAgent) ? rawAgent : null;
  if (agent === null) return { error: `unknown agent ${JSON.stringify(rawAgent)}` };
  let model;
  if (rawModel !== undefined && rawModel !== "") {
    if (typeof rawModel !== "string") return { error: `invalid model ${JSON.stringify(rawModel)}` };
    const m = rawModel.trim().toLowerCase();
    if (m && m !== "default") {
      if (!MODEL_RE.test(m)) return { error: `invalid model ${JSON.stringify(rawModel)}` };
      if (agent === "agy" && CLAUDE_MODEL_RE.test(m)) return { error: `model "${m}" is a Claude model, not a Gemini/agy model` };
      if (agent === "codex" && (CLAUDE_MODEL_RE.test(m) || /^gemini-/i.test(m))) return { error: `model "${m}" isn't a Codex model` };
      if (agent !== "agy" && agent !== "codex" && /^gemini-/i.test(m)) return { error: `model "${m}" is a Gemini model (pass agent "agy")` };
      if (agent !== "agy" && agent !== "codex" && !CLAUDE_MODEL_RE.test(m)) return { error: `model "${m}" isn't a Claude model: name opus, sonnet, haiku, fable or a claude-* id (aliases like best can resolve to Fable)` };
      if (isFable(m) && !designer) return { error: FABLE_ON_BOARD };
      model = m;
    }
  }
  let effort;
  if (rawEffort !== undefined && rawEffort !== "") {
    if (typeof rawEffort !== "string") return { error: `unknown effort ${JSON.stringify(rawEffort)}` };
    const e = rawEffort.trim().toLowerCase();
    if (e && e !== "default") {
      if (!EFFORTS.includes(e)) return { error: `unknown effort ${JSON.stringify(rawEffort)} (expected ${EFFORTS.join(", ")})` };
      if (agent === "agy" && !AGY_EFFORTS.includes(e)) return { error: `effort "${e}" isn't offered for Gemini (expected ${AGY_EFFORTS.join(", ")})` };
      if (agent === "codex" && !CODEX_EFFORTS.includes(e)) return { error: `effort "${e}" isn't offered for Codex (expected ${CODEX_EFFORTS.join(", ")})` };
      effort = e;
    }
  }
  return { ...(agent ? { agent } : {}), ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
}

// Only + → Feature carries featurePick. An empty object follows the PM.
// Older clients and New in Features keep their original brainstorm route.
function newFeature(p, raw, designer) {
  if (!designer) return { error: "Choose the Feature model on the board." };
  if (!askerOn(p)) return { error: "Feature model selection needs the read-only asker enabled." };
  if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
      Object.keys(raw).some(k => !["agent", "model", "effort"].includes(k))) return { error: "Invalid Feature choice" };
  const inherited = !Object.keys(raw).length;
  const choice = inherited ? featureDefault(pmVitals(p), pmConfigOf(p.data)) : raw;
  if (choice.agent === "agy") return { error: "Gemini cannot verify read-only Feature access. Choose Claude or Codex." };
  if (!["codex", "claude"].includes(choice.agent)) return { error: "Choose a Feature provider" };
  const pick = parsePick(choice, { designer });
  if (pick.error) return pick;
  const listed = pick.agent === "codex" ? Object.hasOwn(CODEX_MODEL_LABEL, pick.model)
    : !pick.model || ["opus", "sonnet", "fable"].includes(pick.model);
  // Effort alone can change on the PM model, including a custom model ID.
  if (!inherited && !listed) {
    const pm = featureDefault(pmVitals(p), pmConfigOf(p.data));
    if (pm.agent !== pick.agent || !pick.effort || (pick.model && pick.model !== pm.model))
      return { error: "Choose a listed Feature model" };
    const checked = parsePick({ ...pm, effort: pick.effort }, { designer });
    if (checked.error) return checked;
    Object.assign(pick, checked);
  }
  if (!detectHarnesses()[pick.agent]) return { error: `${pick.agent} is unavailable. Choose another Feature model.` };
  return pick;
}

/** Formats a card's non-default pick for CLI / bell / board ("Gemini · Medium", "Codex · Astra 6.3 · Medium", "Opus · High", etc.), or "" for default. */
export function formatPick({ agent, model, effort } = {}) {
  const EFF = { low: "Low", medium: "Medium", high: "High", xhigh: "XHigh", max: "Max" };
  const eff = effort ? (EFF[effort] ?? effort) : "";
  if (!agent && !model && !effort) return "";
  let who;
  if (agent === "agy") {
    if (!model || model === "gemini-4-neon") who = "Gemini";
    else if (model === "gemini-pro-orchestrator-neon") who = "Orchestrator (Neon)";
    else if (model === "gemini-pro-orchestrator") who = "Orchestrator (Carbon)";
    else if (model === "gemini-pro-orchestrator-argon") who = "Orchestrator (Argon)";
    else who = model.split("-").map(w => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");
  } else if (agent === "codex") {
    who = model ? `Codex · ${CODEX_MODEL_LABEL[model] ?? model}` : "Codex";
  } else if (model) {
    who = /^(opus|sonnet|haiku|fable)$/i.test(model) ? model[0].toUpperCase() + model.slice(1).toLowerCase() : model;
  } else {
    who = "Claude";
  }
  return eff ? `${who} · ${eff}` : who;
}

const list = (f) => { const l = readJson(f, []); return Array.isArray(l) ? l : []; };

/** Starts the asker on a job (T339; the tests swap it with setAskerStarter). */
let starter = startAsker;
export const setAskerStarter = (f) => { starter = f ?? startAsker; };
/** A board question's answer (T339): the asker's, a read-only Claude of its own, when the project has it (askerOn), else
 *  the PM's, rung as an /ask turn (`line`, the bell's). `job` (core/asker.mjs answer): the question the answer is for, its
 *  thread's first question, the text a resumed thread is sent, the whole thread for a fresh one, the images. */
function toAnswer(p, line, job) {
  // `queued` (T549): when the designer asked, which can be well before the job starts (it waits its thread's turn)
  if (askerOn(p)) starter(p, { ...job, queued: new Date().toISOString() });
  else bell(p, line);
}
export { ideasFile };
/** The idea `id` names, with its chat, as the board shows it (a Brainstorm, or an Ask question that is one), or undefined. */
const ideaRoot = (p, id) => (/^Q\d+$/.test(id) ? questionsFor(p).find(q => q.id === id && (q.brainstorm || isAsked(q))) : undefined);
/** Whether To do note `id` is an idea (T549): one no Brainstorm or study made. A note a Brainstorm made is that idea's
 *  card, and one a study names as its card is the study's (T552: read with the studies, as the board's state is). */
const noteIsIdea = (p, id, marks) => !(id in ideasNow(p, marks).cardIdea);
const ideasNow = (p, marks) => ideasOf({ questions: questionsFor(p), todo: list(p.todo), next: list(p.next), taken: list(p.taken), ...studiesOf(p), marks, decides: decidesOf(p), joins: joinsOf(p) });
/** Idea `id` as the board shows it now: read as the board's own state is (progress, merges and releases too), so a card
 *  that landed while still in taken.json never leaves its idea looking open here and Done there. */
const ideaState = (p, id) => (readState(p.project, { readOnly: true }).ideas ?? []).find(i => i.id === id);
/** Whether an idea's chat takes a message (T858): all but a dropped one, a Parked or Done one Active again by it (T1027, wake). */
const ideaTalks = (p, id) => { const i = ideaState(p, id); return !!i && !(i.dropped && i.state === "done"); };
/** Whether a message to idea `it` wakes it: it is Parked or Done, or Active over a Park or Drop of the designer's, for a
 *  later look or a card still open (`mark`, its own), which would else have it put aside again once that is over. */
const sleeps = (p, it, mark = marksFor(p, it)[it?.id]) => !!it && !it.aside && it.from !== "todo" && (it.state !== "active" || !!mark?.parked || !!mark?.dropped);
/** Runs `say`, which saves a message in idea `it` and wakes it: one that sleeps in one hold of the queue, since its cards go
 *  back there, so a busy queue refuses the message with nothing saved. */
const wakes = (p, it, say) => (sleeps(p, it) ? withQueueLock(p.data, say) : say());
/** The designer went on with idea `it` (as it was before that press or message, sent at `at`; `did`, what they did, before
 *  the idea's name): a Parked or Done one is Active again (T1027), its chat's session going on, and the cards its Park took
 *  out of Queued are back there, as by Pick up in its view. Rings the PM, whom Park told. */
function wake(p, it, at, did = "wrote in") {
  if (!sleeps(p, it)) return;
  const was = marksFor(p, it)[it.id] ?? {}, word = was.parked || it.state === "parked" ? "parked" : was.dropped ? "dropped" : "finished";
  const cards = withQueueLock(p.data, () => {
    const marks = marksFor(p, it), { cards: held = [], ...rest } = lifted(marks[it.id] ?? {}, !!it.build);
    writeJson(ideasFile(p), { ...marks, [it.id]: { ...rest, pickedUp: at } });
    if (held.length) writeJson(p.next, [...list(p.next), ...held.map(c => ({ ...c, at }))]);
    return held;
  });
  const ids = cards.map(c => c.id);
  bell(p,
    { kind: "idea", id: it.id, how: "pickup", text: `The designer ${did} the ${word} idea ${it.id} (${it.title}): it is Active again.${ids.length ? ` Back in Queued: ${ids.join(", ")}.` : ""}`, ...(ids.length ? { cards: ids } : {}) },
    ...cards.map(c => ({ kind: "next", text: c.text, id: c.id, ...ring(p, c) })));
}
/** Runs `press`, which returns an error's words or "", and wakes idea `it` by it, as wakes and wake do for a message. */
const goesOn = (p, it, did, press) => wakes(p, it, () => {
  const at = new Date(Date.now() - 1).toISOString(), no = press();
  if (!no) wake(p, it, at, did);
  return no;
});
/** The ideas that answers `a` (an answer's action, or answers') go on with (T1027), as they are now, each with the item: a
 *  look or decide of the idea itself or of a study on it (`ideaItems`), answered with words of the designer's own. A bare
 *  option or Good settles the item and leaves the idea where it was put, and so does any answer on a task of it. */
function answeredIdeas(p, a) {
  const q = readJson(p.queue, {}), up = [...(q.look ?? []), ...(q.decide ?? [])];
  const noted = (a.kind === "answers" ? (Array.isArray(a.answers) ? a.answers : []) : [a]).filter(x => ownWords(up.find(y => y.id === x?.id), noImagesLine(String(x?.text ?? "").trim())));
  if (!noted.length) return [];
  const { ideas = [], ideaItems = {} } = readState(p.project, { readOnly: true });
  return noted.map(x => ({ item: x.id, it: ideas.find(i => i.id === ideaItems[x.id]) })).filter(({ it }, i, all) => it && all.findIndex(y => y.it === it) === i && takes(p, it) && sleeps(p, it));
}
/** Whether idea `it` can be gone on with but by Pick up: not one dropped and in Done, which takes no messages either (T858). */
const takes = (p, it) => !it || !(it.state === "done" && (it.dropped || marksFor(p, it)[it.id]?.dropped));
/** A park or drop reason: one line, at most this long. */
export const IDEA_REASON_MAX = 200;
/** The queued ones (next.json) of an idea's `cards`, as the board lists them on it (T1026). */
const queuedOf = (p, cards) => list(p.next).filter(t => t.id && cards.includes(t.id));
/** The project's marks, with a verdict given on a study's own row before it joined idea `it` moved to the idea (T1026). */
const marksFor = (p, it) => adoptMark(marksOf(p), it?.id, it?.prototype?.verdict?.via);
/** Why an idea was put aside, from its mark: "parked: <reason>", "dropped: <reason>" or "". */
const asideOf = (mark) => { const put = mark?.parked ?? mark?.dropped; return put ? `${mark.parked ? "parked" : "dropped"}${put.reason ? `: ${put.reason}` : ""}` : ""; };
/** What a picked-up Brainstorm's fresh session starts from (T535): its summary (T864) when it has one, its concept and
 *  its conclusion, never the chat. A summary written before the last messages (picked up within its half hour, or its
 *  run failed) comes with the designer's words since, so a changed mind isn't lost. */
function seedOf(p, root, mark, summary = null) {
  const concept = (root.concepts ?? []).findLast(c => c.draft?.text)?.draft.text;
  const why = asideOf(mark), later = summary ? saidIn(p, root.id).filter(q => q.at > summary.upTo) : [];
  return [
    `The designer picked the idea ${root.id} up again${why ? ` (it was ${why})` : ""}. This is a fresh session: you have none of the earlier chat, only what is below.`,
    `The idea: ${root.text}`,
    ...(summary ? [summaryText(summary)] : []),
    ...(later.length ? [`What the designer said after that summary was written, in their own words (your answers aren't here). Where it differs from the summary, it holds; ask when one isn't clear without its answer:\n\n${later.map(q => `${q.id}: ${wordsOf(p, q)}`).join("\n\n")}`] : []),
    ...broughtBack(p, root.id).map(broughtLine),
    concept ? `Its concept, as last written:\n\n${concept}` : "No concept was written for it.",
    root.conclusion?.text ? `Its conclusion: ${root.conclusion.text}` : "It has no conclusion yet.",
  ].join("\n\n");
}
/** A turn's job on Brainstorm `rootId`'s thread, seeded when the idea was picked up (T535): a fresh session is sent the
 *  seed, the turns since and `last` (this turn's ask), never the chat before the pick-up (`whole`, what any other fresh
 *  session gets); `since` (the pick-up's time) has the asker start fresh over a session older than it, one that a turn
 *  still running at the pick-up put back. A message (`message`) on an idea never picked up starts from its summary (T864)
 *  once it has one, with the turns the summary doesn't cover, in place of the whole chat; a job that writes from the
 *  thread (a Make, Summarize to doc) is always sent it whole. */
function seededJob(p, root, last, whole, skip, { message = false } = {}) {
  const rootId = root.id;
  const mark = marksOf(p)[rootId], seed = mark?.seed, summary = message ? summaryOf(p, rootId) : null;
  const context = seed?.text ? { full: seededThread(p, rootId, seed, last, skip), since: seed.at } : { full: summary ? summedThread(p, root, mark, summary, last, skip) : whole };
  return { ...context, ...(root.featurePick ? { featurePick: root.featurePick } : {}), ...(root.chatModel ? { chatModel: root.chatModel } : {}) };
}
/** A fresh session's prompt on a picked-up idea: its seed, the turns since the pick-up, then `last` (this turn's ask). */
function seededThread(p, rootId, seed, last, skip) {
  const turns = list(p.questions).filter(q => q.followUp === rootId && q.id !== skip && q.at > seed.at), said = turnsSaid(p, turns);
  // with what its side threads brought back since (T869; the seed has those before), each in its place among them
  const parts = [...turns.map((q, i) => ({ at: q.at, text: said[i] })), ...broughtBack(p, rootId).filter(b => b.at > seed.at).map(b => ({ at: b.at, text: broughtLine(b) }))];
  return [seed.text, ...parts.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).map(x => x.text), last].join("\n\n");
}
/** What the designer said in idea `id`'s chat, its first message and each one after, without its Makes. */
const saidIn = (p, id) => list(p.questions).filter(q => q.id === id || (q.followUp === id && !q.makeIdea && !q.makeTask && !q.makeStudy && !q.makeConcept)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
/** A message's words, with its attachments' paths. */
const wordsOf = (p, q) => `${q.text}${q.images?.length ? attachmentLines(q.images.map(i => path.join(p.data, i))) : ""}`;
/** Turns as a fresh session reads them: the designer's words, their attachments, and the answer. */
function turnsSaid(p, turns) {
  const answers = readJson(p.questionAnswers, {});
  return turns.map(q => `The designer: ${wordsOf(p, q)}${answers[q.id]?.text ? `\n\nYou answered: ${answers[q.id].text}` : ""}`);
}
/** A fresh session's prompt on an idea with a summary (T864): the summary, why it is put aside if it is, the turns since
 *  what the summary covers (always the last one, which this turn answers to), then `last`. The summary's run saw no
 *  attachment, so those of the turns it covers are named with their message. */
function summedThread(p, root, mark, summary, last, skip) {
  const turns = saidIn(p, root.id).filter(q => q.id !== skip);
  const since = turns.filter((q, i) => q.at > summary.upTo || i === turns.length - 1), why = asideOf(mark);
  const attached = turns.filter(q => q.images?.length && !since.includes(q));
  // the Fable reviews and the side threads' lines (T869) that came back: the summary is of the chat alone
  const answers = readJson(p.questionAnswers, {}), reviews = (root.reviews ?? []).filter(r => answers[r.id]?.text && !answers[r.id].failed).map(r => `An earlier Fable review (${answers[r.id].at}):\n${answers[r.id].text}`);
  return [`This is a fresh session on the idea ${root.id}: you have none of the earlier chat, only what is below.${why ? ` The idea is ${why}.` : ""}`,
    `The idea: ${root.text}`, summaryText(summary), ...(attached.length ? [`Attached earlier, not read for the summary:\n\n${attached.map(q => `With ${q.id}: ${wordsOf(p, q)}`).join("\n\n")}`] : []), ...reviews, ...broughtBack(p, root.id).map(broughtLine), `Its last turns:`, ...turnsSaid(p, since), last].join("\n\n");
}
/** A side thread's action (T869): open one on a line of idea `a.id`'s chat, say something in it, bring it back, or remove
 *  it. Each turn is a job on the thread's own session (`thread`, its id), never the main chat's, and `side` names the idea
 *  it is on. What it brings back reaches the main chat with that chat's next turn (broughtBack). No bell. */
function sideAction(p, ids, a) {
  const id = String(a.id ?? ""), root = ideaRoot(p, id), sideId = String(a.side ?? "");
  if (!root) return `no idea ${id} on this board`;
  if (a.kind === "idea-side-remove") return removeSide(p, id, sideId);
  if (!askerOn(p)) return "A side thread needs the asker, and this project answers questions through the PM";
  if (!ideaTalks(p, id)) return `${id} is dropped: it takes no messages`;
  const text = String(a.text ?? "").trim(), long = tooLong("This message", text, MAX_QUESTION);
  if (long) return long;
  if (a.kind === "idea-side-say" && !text) return "an empty message";
  const was = ideaState(p, id);
  const r = wakes(p, was, () => {
    const r = a.kind === "idea-side" ? startSide(p, ids, root, { on: String(a.on ?? ""), line: a.line, by: a.by }, text)
      : sideTurn(p, ids, id, sideId, a.kind === "idea-side-say" ? text : undefined);
    if (text && !r.error && r.turn) wake(p, was, r.turn.at);
    return r;
  });
  if (r.error) return r.error;
  if (!r.turn) return ""; // opened, nothing asked yet
  const ask = sideAsk(r.turn);
  starter(p, { id: r.turn.id, thread: r.side.id, side: id, text: ask, full: sideFull(p, root, r.side, r.turn, ask), brainstorm: !!root.brainstorm, ...(root.featurePick ? { featurePick: root.featurePick } : {}), queued: r.turn.at });
  return "";
}
/** A fresh session's prompt in side thread `side`: the idea, its summary when it has one, the message the line is in, the
 *  line, what was said in the thread before `turn`, then `ask`. */
function sideFull(p, root, side, turn, ask) {
  const summary = summaryOf(p, root.id), on = [root, ...(root.thread ?? [])].find(q => q.id === side.on), before = side.turns.filter(t => !t.back && t.id !== turn.id);
  return [`This is a side thread on the idea ${root.id}: a short conversation of its own about one line of that idea's chat. You have only what is below.`,
    `The idea: ${wordsOf(p, root)}`, ...(summary ? [summaryText(summary)] : []),
    ...(on ? [`The message the line is in (${on.id}):`, ...turnsSaid(p, [on])] : []),
    `The line, ${side.by === "you" ? "the designer's words" : "from your answer"}: "${side.line}"`,
    ...(before.length ? ["The side thread so far, oldest first:", ...turnsSaid(p, before)] : []), ask].join("\n\n");
}
/** `<id>, the designer asks: <text>`: a new thread's first prompt for the asker. */
const asks = (q) => `${q.id}, the designer ${q.brainstorm ? "starts a brainstorm" : "asks"}: ${q.text}`;

/** The rule an action is made from (T873): its `passage` names a Knowledge document and a rule, and the words and the link
 *  are read from the document, never taken from the page. { passage, text } to go with the line; { error }; {} for none. */
function fromRule(p, a, text) {
  if (a.passage === undefined) return { text, passage: {} };
  const { doc, rule } = a.passage ?? {};
  if (typeof doc !== "string" || typeof rule !== "string") return { error: "\"passage\" names its document and its rule" };
  try {
    const passage = passageAt(p, { doc, rule });
    return { text: `${text}\n\n${passageText(passage)}`, passage: { passage } };
  } catch (e) { return { error: pageWords(e, "the board couldn't read the rule's document") }; }
}

/* ---------------- a task made from a rule, sorted (T873) ---------------- */

/** How a sorted card's question starts: the rule and the task, as the card had them. The question's text is in the digest its
 *  Yes is checked against, so this, and no field beside it, says what it was asked about (askedOf). */
const saidOf = (card) => `You asked, from the rule ${card.passage.rule}: “${typedOf(card.text)}”`;
/** Whether question `d` is about card `x` as it is now: one edited since asks for something else. */
const askedOf = (d, x) => !!x.passage && `${d.q ?? ""}\n\n`.startsWith(`${saidOf(x)}\n\n`);
const waitsFor = (id) => `Waits for your answer to ${id}`;
/** Card `item`'s sorting question: the one it waits for (`sortAsk`), or one still open beside a card the designer started
 *  all the same (`sortBeside`, T929): it holds nothing, but its answer is carried out as any (answeredSort). */
const askOf = (item) => item.sortAsk ?? item.sortBeside;
/** Whether that question is still up. */
const askOpen = (p, item) => !!askOf(item) && (readJson(p.queue, null)?.decide ?? []).some(d => d.id === askOf(item));
/** How a card held for its sorting question or the designer's answer is let go. */
const letGo = (p, item) => (askOpen(p, item) ? "their answer on the board, or their own Start it next there, lets it go" : "that question is off the board, so their own Start it next there lets it go");
/** Why queued card `item` can't be started or its hold changed by anyone but the designer (T906): it is held while it is
 *  sorted, or for their answer. `sortAsk` goes when that answer is carried out (answeredSort), never on the answer alone:
 *  a Yes to new words takes the card off instead. "" for any other card and any other hold, the PM's own above all. Read it under the
 *  queue's lock, on the card as the queue has it then. */
export function designerHold(p, item) {
  const why = item?.hold?.reason, id = item?.id ?? "the card";
  if (item?.sort === "sorting" && why === SORTING) return `${id} is still being sorted (does it change the rule, or only its words?): that lets it go or asks the designer, and their own Start it next on the board lets it go now`;
  if (item?.sortAsk && why === waitsFor(item.sortAsk)) return `${id} waits for the designer's answer to ${item.sortAsk}: ${letGo(p, item)}`;
  return "";
}
/** What a card made from a rule, queued now, carries while the asker sorts it: held, so nobody starts it. One whose
 *  question the designer hasn't answered waits for that answer again, though the question was cleared without it (T906),
 *  unless it was edited: then it is sorted anew. {} for any other card, one sorted already, and with the asker off (the
 *  PM sorts it, as sortedText says). `then`: a hold it is queued with, the designer's own condition (T929): kept under
 *  this one (`was`, as under the harness line's), and the card's hold again once this one goes (released). */
function toSort(p, item, at, then) {
  if (!item.passage) return {};
  const held = (reason) => ({ reason, at, ...(then ? { was: then } : {}) });
  // (`sortAsk`, its question, goes with the designer's own answer, their Start it next, or an edit)
  if (item.sortAsk) return { hold: held(waitsFor(item.sortAsk)) };
  // (its id names the run's files, and one kept from an older file could be anything)
  return (!item.sort || item.sort === "sorting") && askerOn(p) && (!item.id || /^T\d+$/.test(item.id)) ? { sort: "sorting", hold: held(SORTING) } : item.sort === "sorting" ? { sort: undefined } : {};
}
/** The queue line's bell for `item`, and its sorting run when it has to be sorted first (settleSort rings it again then).
 *  It rings at once all the same: that line is what says the card is the designer's (core/next.mjs unqueue). */
function queuedRing(p, item, extra = {}) {
  bell(p, { kind: "next", text: sortedText(item), ...(item.id ? { id: item.id } : {}), ...extra, ...ring(p, item) });
  if (item.sort === "sorting" && item.passage && /^T\d+$/.test(item.id) && askerOn(p)) starter(p, { id: item.id, thread: item.id, kind: "sort", task: typedOf(item.text), queued: new Date().toISOString() });
}
/** Card `item` with its label, and its hold off when that is the one `reason` gives (back to the one it was queued with,
 *  toSort's `then`): anyone else's stays. A category the PM
 *  gave it while it was held doesn't say it has seen the label: marked as the board's again, its ring isn't folded away
 *  (doorbell/hooks/bell.ts). */
const released = ({ sortAsk, sortBeside, ...item }, sort, reason) => ({ ...(item.hold?.reason !== reason ? item : item.hold.was ? { ...item, hold: item.hold.was } : unhold({ ...item })), sort, ...(item.category ? { categoryBy: "board" } : {}) });

/**
 * Carries out what the asker said of Queued card `id` (core/asker.mjs sortTask): { label, why, wording }.
 * Changes the rule: the card is an ordinary task, and the rule changes by its own question later (card 13's way).
 * Wording only, or unsure: one question in For you, named after the card, which waits for it. With new words that can
 * go in, it shows them beside the old ones and its Yes writes them (answeredSort); with none, it asks which it is.
 * A card no longer waiting to be sorted (sent back, taken), or edited since (`task`: what was sorted), is left alone.
 */
export function settleSort(p, id, { label, why = "", wording = "" }, task) {
  withAnswerLock(p.queue, () => withQueueLock(p.data, () => {
    const next = list(p.next), card = next.find(x => x.id === id);
    if (card?.sort !== "sorting" || !card.passage || (task !== undefined && typedOf(card.text) !== task)) return;
    const put = (now) => writeJson(p.next, next.map(x => (x === card ? now : x)));
    if (label === CHANGES) {
      const now = released(card, CHANGES, SORTING);
      put(now);
      bell(p, { kind: "next", text: sortedText(now, why), id, ...ring(p, now) });
      return;
    }
    const q = readJson(p.queue, null);
    if (!q) throw new Error("the queue can't be read");
    const { passage } = card, at = new Date().toISOString();
    const used = new Set([...[q.decide, q.look, q.run].flatMap(l => l ?? []).map(d => d.id), ...readLedger(p.ledger).flatMap(s => s.entries.map(e => e.id)), ...Object.keys(readJson(path.join(p.data, "rule-changes.json"), {}) ?? {})]);
    let n = 1;
    while (used.has(`D-${id}wording${n > 1 ? n : ""}`)) n++;
    const base = { id: `D-${id}wording${n > 1 ? n : ""}`, sorts: id, passage, asked: at };
    const said = `${saidOf(card)}${why ? `\n\n${why}` : ""}`;
    let item = null, stuck = "", reads = "", unread = "";
    try { reads = passageAt(p, passage).words; } catch (e) { unread = e.message; }
    if (wording) {
      try {
        if (unread) throw new Error(unread);
        item = askWording(p, { ...base, title: `${label === WORDING ? "Only the wording" : "Only the wording, or a new rule"}: ${passage.rule} (${id})?`,
          q: `${said}\n\n${label === WORDING ? "This changes how the rule is written, not what it asks for." : "I can't tell whether this changes what the rule asks for."} Yes writes the new words into the document at once, with no card and no merge, and keeps the old ones on its Changes line.`,
          rec: label === WORDING ? SORT_YES : SORT_NO, options: [SORT_YES, SORT_NO], rule: { doc: passage.doc, id: passage.rule, wording, card: id } });
      } catch (e) { stuck = `\n\nThe new words can't go in: ${e.message}.`; }
    }
    item ??= { ...base, title: `Does it change the rule, or only its words: ${passage.rule} (${id})?`,
      q: `${said}\n\n${label === WORDING ? "This looks like how the rule is written, not what it asks for, but the new words can't go in now" : "I can't tell whether this changes what the rule asks for"}. Nothing is written into the document by this answer.${stuck}\n\n${reads ? `It reads now: ${reads}` : `It read: ${passage.words}`}`,
      rec: label === WORDING ? SORT_WORDS : SORT_RULE, options: [SORT_RULE, SORT_WORDS] };
    writeJson(p.queue, { ...q, decide: [...(q.decide ?? []), item] });
    // (its hold gone, the designer pressed "Start it next" meanwhile: that stands, and the question is asked beside it; so does a hold someone else put on it)
    put({ ...card, sort: item.rule ? label : UNSURE, ...(card.hold?.reason === SORTING ? { sortAsk: item.id, hold: { ...card.hold, reason: waitsFor(item.id), at } } : { sortBeside: item.id }) });
  }));
}
const SORT_YES = "Yes, write these words in", SORT_NO = "No, it changes the rule: keep the task";
const SORT_RULE = "It changes the rule: keep the task", SORT_WORDS = "Only its words";

/**
 * After the designer's answers `given` ([id, text]) are saved: a sorted card's question is carried out. A Yes to new words
 * is checked where any rule change's is (core/knowledge-docs.mjs stateOf: the designer's stamped press, on this very
 * question and these very words) and written in by landRules; then its card is off the list. Any other answer that settles
 * it lets the card go to the PM. It never throws: the answer stands, and what went wrong is rung to the PM.
 */
function answeredSort(p, q, given, designer) {
  for (const [id, text] of given) {
    const d = (q.decide ?? []).find(x => x.id === id && typeof x.sorts === "string");
    if (!d || !text) continue;
    const tell = (words) => bell(p, { kind: "held-merge", id, text: `${d.sorts}: ${words}` });
    if (!designer) { tell(`${id} was answered (“${text}”) without the designer's own press, so nothing was done: the card still waits.`); continue; }
    // the card this answer is for (it waits for it, or the designer started it all the same), as it was asked about: one edited since stays, to be sorted anew
    const asked = (x) => x.id === d.sorts && askOf(x) === id && askedOf(d, x);
    try {
      let sort = [SORT_NO, SORT_RULE].some(o => text.startsWith(o)) ? CHANGES : text.startsWith(SORT_WORDS) ? WORDING : UNSURE, failed = "";
      if (/^Yes\b/.test(text) && d.rule) {
        // the card it takes off is the one the asked question names (`rule` is in the digest landRules checks, `sorts` isn't)
        if (d.rule?.card !== d.sorts) { tell(`${id} names two cards (${d.rule?.card ?? "none"} in its rule), so nothing was done.`); continue; }
        let said;
        const wrote = [];
        // `at`: the last merge commit is another card's, so the document never goes into it
        try { said = landRules(p, { id, only: true, wrote, at: "answer" }).join(" "); } catch (e) { said = e.message; }
        if (wrote.includes(id)) {
          withQueueLock(p.data, () => {
            for (const f of [p.next, p.todo]) if (list(f).some(asked)) writeJson(f, list(f).filter(x => !asked(x)));
          });
          const left = [p.next, p.todo].some(f => list(f).some(x => x.id === d.sorts));
          tell(`the designer said Yes to the new words, and they are in the document. ${list(p.taken).some(x => x.id === d.sorts && !x.closed) ? "The card was taken already: stop it, there is nothing to build." : left ? "The card stays: it isn't waiting for this answer any more." : "Nothing to build: the card is off the list."} ${said}`);
          continue;
        }
        [sort, failed] = [UNSURE, ` The rule isn't written. ${said}`];
      }
      let rung = false;
      withQueueLock(p.data, () => {
        // back on To do meanwhile: it keeps the label for when it is queued again
        if (list(p.todo).some(asked)) writeJson(p.todo, list(p.todo).map(x => (asked(x) ? { ...x, sort, sortAsk: undefined, sortBeside: undefined } : x)));
        const next = list(p.next), card = next.find(asked);
        if (!card) return;
        const now = released(card, sort, waitsFor(id));
        writeJson(p.next, next.map(x => (x === card ? now : x)));
        bell(p, { kind: "next", text: sortedText(now, `The designer answered ${id}: ${text}${failed}`), id: now.id, ...ring(p, now) });
        rung = true;
      });
      if (failed && !rung) tell(`${id} was answered “${text}”.${failed}`);
    } catch (e) { tell(`${id} is answered (“${text}”), but it wasn't carried out: ${e.message}`); }
  }
}

/** A card's category as the board queues it (T465): the one the designer picked (`a.category`, when it is one), else the
 *  board's guess from its words; either way marked `categoryBy: "board"`, so the doorbell still rings its queue line
 *  (doorbell/hooks/bell.ts reads any other category as the PM's, a card it has seen) and the PM's no-category check
 *  doesn't fire. A later pick (the board's, or `ringmaster next category`) drops the mark. */
function boardCategory(p, a, text) {
  return { category: categoryNamed(readCategories(p.data), a.category) ?? guessCategory(text), categoryBy: "board" };
}
/** Moves to-do `item` into Queued with its number, at the end, and rings it: the board's
 *  Queue, and `ringmaster next queue` (T772) with `decide`, the decide the designer approved it in, kept on the card as
 *  `queueDecide`, and with `hold` when that go had a condition. That one keeps a category the card has; the board's is its pick or its guess. The caller holds the
 *  queue's lock (T896) around its read of `item` and this. Returns why not, "" when moved. */
export function queueTodo(p, item, { category, decide, hold } = {}) {
  const now = { ...item, ...(decide && item.category ? {} : boardCategory(p, { category }, typedOf(item.text))), ...(hold ? { hold } : {}), ...toSort(p, item, new Date().toISOString(), hold), ...(decide ? { queueDecide: decide } : {}) };
  const cards = (l) => (Array.isArray(l) ? l : []);
  const put = updateJson(p.next, [], l => [...cards(l), now]);
  if (put.error) return put.error;
  const off = updateJson(p.todo, [], l => cards(l).filter(x => x.id !== item.id));
  if (off.error) { updateJson(p.next, [], l => cards(l).filter(x => x.id !== item.id)); return off.error; }
  queuedRing(p, now);
  return "";
}
/** The card without the board's mark: its category is now someone's pick. */
function dropGuess(x) {
  const { categoryBy, ...rest } = x;
  return rest;
}

/** Clears a Queued line's hold (next.json `hold: {reason, at}`, set by `ringmaster next hold`). The one place a hold is
 *  released: `ringmaster next unhold`, a line sent back to To do, and the board's Nudge (T30). */
export function unhold(item) {
  delete item.hold;
  return item;
}

/** The longest a to-do (added or edited) and an answer may be, in characters: the doorbell carries the text whole
 *  into the PM's context, so a pasted wall of text is refused rather than rung. */
export const MAX = { todo: 2000, answer: 4000 };
const tooLong = (what, text, max) => (text.length > max ? `${what} is ${text.length.toLocaleString("en-CA")} characters; the most is ${max.toLocaleString("en-CA")}` : "");

/** A to-do's images (D257): up to 4, 5 MB each, PNG, JPEG, WebP or SVG (T200). The store is dumb: files in the data folder's
 *  attachments/ (git-ignored by its own .gitignore), named by the server; a to-do holds their paths from the data folder.
 *  A to-do's screen recordings (T229) are kept beside them and ride in the same `images` list (so they go wherever the
 *  images go: queued, taken, the bell, a merge decide's card), within the same 4: MP4, MOV or WebM, 30 MB each. A
 *  question takes images only. */
export const IMAGE = { most: 4, bytes: 5 * 1024 * 1024, dir: "attachments" };
export const RECORDING = { bytes: 30 * 1024 * 1024 };
/** A long paste kept as a file (T654): plain UTF-8 text, .txt or .md, 1 MB at most. It rides in the same `images` list
 *  (counted in its 4) so it goes wherever an image goes, and the PM reads it by its path. */
export const TEXT = { bytes: 1024 * 1024 };
const KINDS = { png: "PNG", jpg: "JPEG", webp: "WebP", svg: "SVG" };
const VIDEO_KINDS = { mp4: "MP4", mov: "MOV", webm: "WebM" };
const NAME = /^attachments\/[a-z0-9-]+\.(png|jpg|webp|svg|mp4|mov|webm|txt|md)$/;
/** A stored path is a pasted text's (T654), by the name the server gave it. */
export const isText = (rel) => typeof rel === "string" && /\.(txt|md)$/.test(rel);
/** The bytes are plain text (T654): UTF-8 throughout, no NUL. */
export function isPlainText(b) {
  try { return !new TextDecoder("utf-8", { fatal: true }).decode(b).includes("\0"); } catch { return false; }
}
/** A stored path is a recording's (T229), by the name the server gave it. */
export const isRecording = (rel) => typeof rel === "string" && /\.(mp4|mov|webm)$/.test(rel);
// the ftyp brands of an MP4 (ISO base media, H.264 or HEVC, as phones and browsers write them); "qt  " is a QuickTime
// .mov. AVIF and HEIF images use ftyp too, with their own brands, so they are never read as a recording
const MP4_BRANDS = /^(isom|iso[2-9]|mp41|mp42|M4V |M4VP|avc1|hvc1|dash|mmp4|MSNV|3gp[4-6]|f4v )$/;
/** What a recording's bytes say it is (T229): "mp4", "mov", "webm", or "". The extension and the request's type aren't
 *  trusted: an ftyp box with a video brand, or an EBML header whose doctype is webm (a Matroska .mkv isn't taken). */
export function videoKind(b) {
  const s = b.subarray(0, 64).toString("latin1");
  if (s.slice(4, 8) === "ftyp") {
    const brand = s.slice(8, 12);
    if (brand === "qt  ") return "mov";
    return MP4_BRANDS.test(brand) ? "mp4" : "";
  }
  if (s.startsWith("\x1a\x45\xdf\xa3")) return /\x42\x82.webm/.test(s) ? "webm" : "";
  return "";
}
const mb = (n) => `${(n / 1024 / 1024).toFixed(1).replace(/\.0$/, "")} MB`;

/** What an image's bytes say it is: "png", "jpg", "webp", "svg", "gif" (refused), or "". The extension and the
 *  request's type aren't trusted. An SVG needs the whole file (isSvg); the others, their first bytes. */
export function imageKind(b) {
  const s = b.subarray(0, 16).toString("latin1");
  if (s.startsWith("\x89PNG\r\n\x1a\n")) return "png";
  if (s.startsWith("\xff\xd8\xff")) return "jpg";
  if (s.startsWith("RIFF") && s.slice(8, 12) === "WEBP") return "webp";
  if (s.startsWith("GIF8")) return "gif";
  if (isSvg(b)) return "svg";
  return "";
}
// before the root: an XML declaration, a doctype naming svg (its internal subset allowed), comments and whitespace,
// each turn of the star begins with "<" and its whitespace is eaten by the \s* after it (never a turn per whitespace
// character, which costs a backtrack entry each, nor \s+ inside the star: the (a+)* shape); each alternative starts
// differently and a comment can't run past its own "-->", so a miss fails in one pass
const SVG_PROLOG = /^\s*(?:(?:<\?xml\s[^?]*\?>|<!--(?:[^-]|-(?!->))*-->|<!DOCTYPE\s+svg\b[^>[]*(?:\[[^\]]*\]\s*)?>)\s*)*<svg[\s/>]/;
/** The text closes its root at the end: after trailing whitespace and comments (peeled from the end with
 *  lastIndexOf, no regex over the whole text), the last "</svg" closes it, or the text ends in "/>". */
function svgClosed(t) {
  let end = t.trimEnd();
  while (end.endsWith("-->")) {
    const open = end.lastIndexOf("<!--");
    if (open < 0) return false;
    end = end.slice(0, open).trimEnd();
  }
  if (end.endsWith("/>")) return true;
  const close = end.lastIndexOf("</svg");
  return close >= 0 && /^<\/svg\s*>$/.test(end.slice(close));
}
/** An uploaded SVG's policy as the server sends it (T200): no script, no fetch of any kind, its own inline styles only,
 *  a sandboxed origin. */
export const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
/** The bytes are an SVG document (T200): UTF-8 text, no NUL, an <svg> root after an optional prolog, closed at the
 *  end. A light check of the root, not a full XML parse: the server's headers (server.mjs, /api/attachment) and the
 *  board showing it only through <img> are what keep its script from running. */
export function isSvg(b) {
  // anything thrown (bad UTF-8, or a regex engine limit on some input) is a miss, never a crash: saveImage runs
  // outside the request handler's try
  try {
    const t = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(b);
    return !t.includes("\0") && SVG_PROLOG.test(t) && svgClosed(t);
  } catch { return false; }
}
/** Why an upload of `size` bytes can't be kept, by its size alone; "" when it can. */
export const tooBig = (size, recording = false, text = false) => {
  const most = text ? TEXT.bytes : recording ? RECORDING.bytes : IMAGE.bytes;
  return size > most ? `That ${text ? "text" : recording ? "recording" : "image"} is ${mb(size)}; the most is ${mb(most)}` : "";
};
/** What a to-do takes, said when a file is refused (T229). */
export const TAKES = { image: "images can be PNG, JPEG, WebP or SVG", video: "recordings can be MP4, MOV or WebM, up to 30 MB", text: "a pasted text is plain UTF-8, up to 1 MB" };

/** Saves an uploaded image (or, with `recording`, a screen recording, T229) into the project's attachments/. Returns { image } (its path from the data folder) or { error }. */
export function saveImage(root, buf, recording = false) {
  const big = tooBig(buf.length, recording);
  if (big) return { error: big };
  // a recording (T229) is sent as one (its request's type) and must be one by its bytes; an image likewise
  const kind = recording ? videoKind(buf) : imageKind(buf);
  if (recording && !VIDEO_KINDS[kind]) return { error: `That isn't a recording: ${TAKES.video}` };
  if (!recording && !KINDS[kind]) return { error: `${kind === "gif" ? "That's a GIF" : "That isn't an image"}: ${TAKES.image}` };
  return keep(root, buf, kind);
}
/** Saves a long paste (T654) into the project's attachments/ as `ext` ("txt" or "md"). Returns { image } or { error }. */
export function saveText(root, buf, ext = "txt") {
  const big = tooBig(buf.length, false, true);
  if (big) return { error: big };
  if (!isPlainText(buf)) return { error: `That isn't plain text: ${TAKES.text}` };
  return keep(root, buf, ext === "md" ? "md" : "txt");
}
/** Writes an accepted upload into attachments/ under a name of the server's; its path from the data folder. */
function keep(root, buf, ext) {
  const p = projectPaths(root), dir = path.join(p.data, IMAGE.dir);
  fs.mkdirSync(dir, { recursive: true });
  const ignore = path.join(dir, ".gitignore");
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, "# the board's to-do images (D257), recordings (T229) and pasted texts (T654): never committed\n*\n");
  const name = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}.${ext}`;
  fs.writeFileSync(path.join(dir, name), buf);
  return { image: `${IMAGE.dir}/${name}` };
}
/** The file a stored image path names, when it is one of ours and exists; else "". */
export function imageFile(root, rel) {
  if (typeof rel !== "string" || !NAME.test(rel)) return "";
  const f = path.join(projectPaths(root).data, rel);
  try { return fs.statSync(f).isFile() ? f : ""; } catch { return ""; }
}
/** A to-do's (or a question's, T80) `images` from an action: { images } (deduped, in order) or { error }. */
function imagesFrom(root, given, what = "A to-do") {
  if (given === undefined) return { images: [] };
  if (!Array.isArray(given)) return { error: "images must be a list" };
  const images = [...new Set(given)];
  if (images.length > IMAGE.most) return { error: `${what} holds ${IMAGE.most} images at most` };
  const bad = images.find(i => !imageFile(root, i));
  if (bad !== undefined) return { error: `no image ${String(bad)}` };
  // a recording rides with a to-do only (T229): a question takes images
  if (what !== "A to-do" && images.some(isRecording)) return { error: `${what} takes images only, not recordings` };
  return { images };
}
/** A line with `images` set, or without the key when there are none. */
const withImages = (line, images) => { const { images: _, ...rest } = line; return images.length ? { ...rest, images } : rest; };
/** The bell's `images`: absolute paths, so the PM opens them; nothing when the line has none. */
const ring = (p, line) => ({
  ...(line.images?.length ? { images: line.images.map(i => path.join(p.data, i)) } : {}),
  // an idea made from a board question (T69): its id, so the PM can read the question and its answer
  ...(line.question ? { question: line.question } : {}),
});

/** Why Restart PM can't start now, or "": no PM, no doorbell or an older one than this board, one already running, or a
 *  member's question or blocker the PM hasn't answered (it would be lost in the restart). */
export function restartRefusal(p) {
  const state = stateFor(p.name);
  // first: the watchdog's restart (T614) runs on a PM that is down or has no doorbell
  if (restartRunning(readRestart(state))) return "A restart is already running";
  const v = pmVitals(p);
  if (!v || v.state === "down") return "The PM isn't running: start it with ringmaster pm";
  const bell = doorbellStatus(state);
  if (!bell.version) return "The PM's doorbell isn't running, so the board can't restart it: restart the PM in its window (ringmaster pm --continue)";
  if (bell.behind) return "The PM's doorbell is older than this board and can't restart it: restart the PM in its window once (ringmaster pm --continue)";
  const open = openAsks(p);
  if (open.length) {
    const a = open[0], more = open.length > 1 ? ` (and ${open.length - 1} more)` : "";
    return `${a.who} ${a.kind === "blocked" ? "is blocked" : "asked the PM a question"} ${a.age}m ago with no answer yet${more}: the PM answers first, then Restart`;
  }
  return "";
}

/** Restart anyway (T172): why the board can't end a stuck PM and open a fresh one now, or what forceRestart needs. Only a
 *  stuck PM (the vitals' `stuck`: at a prompt or dialog 5 minutes, or an `asked` nobody picked up), only its own Claude
 *  (core/pm-restart.mjs, pmProcess), and only with a terminal in the machine config to open the fresh one in. */
export function forceRefusal(p) {
  const s = pmSession(p), v = pmVitals(p);
  if (v?.restart?.forced && restartRunning(v.restart)) return { why: "A restart is already running" };
  if (!s || !v || v.state === "down") return { why: "The PM isn't running: start it with ringmaster pm" };
  if (!v.stuck) return { why: restartRunning(v.restart) ? "A restart is already running" : "The PM isn't stuck: Restart PM waits for it to be between turns" };
  const terminal = readJson(MACHINE_FILE, {}).terminal;
  if (!terminal) return { why: "The machine config has no terminal, so the board can't open the fresh PM's window: end the PM in its window and start ringmaster pm" };
  const proc = pmProcess(s.pid, p.project, p.pmName, stateFor(p.name));
  if (typeof proc === "string") return { why: proc };
  return { go: { state: stateFor(p.name), project: p.project, name: p.name, pid: s.pid, start: String(s.procStart ?? ""), path: augmentedPath(), terminal, ringmaster: `${HARNESS}/current/bin/ringmaster`, fresh: () => { const n = pmSession(p); return !!n && n.pid !== s.pid; } } };
}

/** Start the PM (T954) pressed by anything but the board's own page: opening an agent's window is the designer's press. */
export const START_ON_BOARD = "The board couldn't tell that this press came from its page: reload the page, or run ringmaster pm in the project's folder";
/** Whether a window for `p`'s PM is open with or without a session in it (T954): the process in pm.json, the tmux session
 *  `ringmaster pm` moves into before its sync and so before that record (bin/ringmaster's names; one started by hand
 *  shows only there), or a start's or a restart's own. Else false: the last start's is gone; null: it never came up. */
function pmWindow(state, pmName) {
  const rec = readJson(pmFile(state), null);
  if (rec?.pid && rec.start && proc.alive(rec.pid, rec.start)) return true;
  const own = startWindow(state), tmux = process.env.RINGMASTER_PM_TMUX_BIN || "tmux", name = String(pmName).replace(/[^A-Za-z0-9_-]/g, "_");
  return own || (tmux !== "none" && spawnSync(tmux, ["-L", `ringmaster-${name}`, "has-session", "-t", `=${name}`], { stdio: "ignore", timeout: 2000 }).status === 0) || own;
}
/** Start the PM (T954): why the board can't open a PM window now, or what forceRestart needs. Only with no PM session, no
 *  start or restart under way, and a terminal in the machine config. An earlier window still open with no session in it (a
 *  slow sync, a folder to trust, a login) would be a second PM, whoever opened it and however that start ended (or its
 *  board did, midway). */
export function startRefusal(p) {
  const state = stateFor(p.name), r = readRestart(state);
  if (restartRunning(r)) return { why: r.start ? "The PM is already starting" : "A restart is already running" };
  if (pmSession(p)) return { why: "The PM is already running" };
  if (pmWindow(state, p.pmName)) return { why: "The PM's window is already open but the PM hasn't started: look at that window, it may be asking you something" };
  const terminal = readJson(MACHINE_FILE, {}).terminal;
  if (!terminal) return { why: "The machine config has no terminal, so the board can't open the PM's window: run ringmaster pm in the project's folder" };
  // the window opens in the project's folder: a relative project, or a relative folder on the PATH, would be read from there
  const dirs = augmentedPath().split(path.delimiter).filter(d => path.isAbsolute(d)).join(path.delimiter);
  return { go: { state, project: path.resolve(p.project), name: p.name, pid: 0, path: dirs, terminal, ringmaster: path.resolve(HARNESS, "current/bin/ringmaster"), extra: { start: true }, window: () => pmWindow(state, p.pmName), fresh: () => !!pmSession(p) } };
}
/** The board's own settings a window's PM needs to be the board's: its home (every setting not given is found there), its
 *  project, config and state, its harness (kept as it is where the board says so) and its Claude and Codex sign-ins. All
 *  but RINGMASTER_NO_SYNC are paths. */
const SAME_BOARD = ["HOME", "RINGMASTER_CONFIG", "RINGMASTER_HARNESS", "RINGMASTER_PROJECT_CONFIG", "RINGMASTER_PROJECT_CONFIG_ROOT", "RINGMASTER_STATE_ROOT", "RINGMASTER_NO_SYNC", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "RINGMASTER_USER_CODEX_HOME"];
/** forceRestart's world for a start (T954): there is no PM to end, so nothing is signalled. The window's PM is this
 *  project's, whatever the board itself was started with (a window may get the board's environment, or none of it, and
 *  opens in the project's folder, so a relative path is made whole here). */
export const startWorld = (o) => ({ ...realWorld, kill: () => {}, alive: () => false,
  run: (args) => {
    fs.rmSync(stateFile(o.state, "pm-start.json"), { force: true });
    const state = path.resolve(o.state);
    const env = { RINGMASTER_PROJECT: o.project, ...Object.fromEntries(SAME_BOARD.filter(k => process.env[k]).map(k => [k, k === "RINGMASTER_NO_SYNC" ? process.env[k] : path.resolve(process.env[k])])), ...(process.env.RINGMASTER_STATE || process.env.RINGMASTER_STATE_ROOT ? { RINGMASTER_STATE: state } : {}) };
    return realWorld.run([...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]), ...args]);
  } });
/** Why a start stopped (T954), from forceRestart's `why` and whether its window is there (pmWindow). One that ran out of
 *  time with no window left, or none ever up, says that instead of "look at its window"; one whose window is up though
 *  its opener failed (it gave no answer in time) says to look at it, never to run a second PM by hand. */
export function startWhy(why, up) {
  if (!why?.startsWith("The window opened but")) return up ? WINDOW_UP : why;
  if (up) return why;
  return up === false ? "The window opened, then closed before the PM started: run ringmaster pm in the project's folder to see why"
    : "No window came up, so the PM wasn't started: run ringmaster pm in the project's folder";
}
/** Carries a start out (T954). */
async function startPm(o) {
  await forceRestart(o, startWorld(o));
  const r = readRestart(o.state);
  if (r?.step !== "stopped") return;
  const why = startWhy(r.why, o.window());
  if (why !== r.why) writeState(o.state, "pm-restart.json", { ...r, why });
}

/** What an Assess question (T99) asks of the PM, after "Assess T<n>: <the idea>." */
export const ASSESS_ASK = "Delegate the research to a read-only sub-agent; answer with a first read on feasibility: how hard, what it touches, risks, the open forks.";
/** Assess (T99): adds the question asking for a feasibility read on To do idea `id` (its text built from the idea, its
 *  images the idea's own still on disk). Returns the question, or why it can't be asked: an id that isn't a To do idea,
 *  or one whose assessment is still waiting on its answer. */
function assess(p, ids, root, id) {
  const idea = list(p.todo).find(x => x.id === id);
  if (!idea) return list(p.next).some(x => x.id === id) ? `${id} is queued: only a To do idea is assessed` : `no idea ${id} in To do`;
  const answers = readJson(p.questionAnswers, {}) ?? {};
  if (list(p.questions).some(q => q.about === id && !q.dismissed && !answers[q.id])) return `${id} is already being assessed`;
  const said = String(idea.text ?? "").trim();
  const text = `Assess ${id}: ${said}${/[.!?]$/.test(said) ? "" : "."} ${ASSESS_ASK}`;
  // its images, not its recordings (T229: a question takes images only)
  const images = (Array.isArray(idea.images) ? [...new Set(idea.images)] : []).filter(i => imageFile(root, i) && !isRecording(i)).slice(0, IMAGE.most);
  return addQuestion(p, ids, text, undefined, images, id);
}

/** The Your work items the designer has viewed (T252, D-T252): each as its id and a stamp of the item as it was viewed,
 *  in the project's state folder, so every screen the board serves (the laptop, the phone) shares them. The switcher's
 *  blue mark counts only the others (state.mjs forYou). The stamp makes an id that comes back (a merge decide answered,
 *  cleared and asked again after a send-back), or an item rewritten, a newer item: unviewed until it's seen again. */
export const viewedFile = (name) => stateFor(name) + "/viewed.json";
/** A queue item's stamp: a hash of the item as the queue has it (items carry no ask time). */
export const itemStamp = (item) => crypto.createHash("sha1").update(JSON.stringify(item ?? null)).digest("hex").slice(0, 16);
/** The viewed items, as id -> stamp. */
export function readViewed(name) {
  const v = readJson(viewedFile(name), {});
  return new Map((Array.isArray(v?.items) ? v.items : []).filter(x => typeof x?.id === "string" && typeof x?.stamp === "string").map(x => [x.id, x.stamp]));
}
/** Whether `item` (a queue item) is viewed as it is now. */
export const isViewed = (viewed, item) => viewed.get(item?.id) === itemStamp(item);
/** Drops the viewed items no longer on `queue` (read by state.mjs forYou each poll), so an item that leaves and comes
 *  back word for word is unviewed again. Writes only when one is dropped; returns the kept map, written or not (T932: a
 *  file that can't be written doesn't stop the poll). */
export function pruneViewed(p, queue) {
  const had = readViewed(p.name);
  if (!had.size) return had;
  const on = new Set(["decide", "look", "run"].flatMap(k => (Array.isArray(queue?.[k]) ? queue[k] : [])).map(x => x?.id));
  const kept = new Map([...had].filter(([id]) => on.has(id)));
  if (kept.size < had.size) try { saveViewed(p, kept); } catch {}
  return kept;
}
const saveViewed = (p, items) => writeState(stateFor(p.name), "viewed.json", { items: [...items].map(([id, stamp]) => ({ id, stamp })) });
/** Marks Your work items viewed (the board's "viewed" action), stamped as the queue has them now. Kept only while the
 *  same item is on the queue, so the file holds the open items and never grows; an id that isn't on it is left out.
 *  Returns "" or why not. */
export function markViewed(p, ids) {
  if (!Array.isArray(ids) || !ids.every(x => typeof x === "string")) return "ids is a list of item ids";
  const q = readJson(p.queue, {});
  const open = new Map(["decide", "look", "run"].flatMap(k => (Array.isArray(q?.[k]) ? q[k] : [])).filter(x => typeof x?.id === "string").map(x => [x.id, itemStamp(x)]));
  const had = readViewed(p.name), next = new Map([...had].filter(([id, st]) => open.get(id) === st));
  for (const id of ids) if (open.has(id)) next.set(id, open.get(id));
  if (next.size === had.size && [...next].every(([id, st]) => had.get(id) === st)) return "";
  try { saveViewed(p, next); } catch (e) { return `can't save it: ${pageWords(e, "the board can't write in its state folder")}`; }
  return "";
}

/** A look's answer that ends its pair (T325): Needs work, with or without its words after it. */
export const endsPair = (text) => /^needs work(?::|$)/i.test(String(text ?? "").trim());

/**
 * Needs work on a paired look ends the pair (T325, the designer: "the decide shouldn't be asked"): the decide the look is
 * `for` comes off the queue with the look's answer, withdrawn (core/withdraw.mjs), not answered. `given` is the batch
 * being written; a decide answered in it, already answered, or gone is left alone, and so is a feedback report's (T821):
 * only the designer's own answer takes that off. Returns null, or what to write: the queue without the decide, the decide
 * and its item, the look that ended it, and the why for the PM's log.
 */
export function pairEnd(q, answers, given) {
  for (const { id, text } of given) {
    if (!endsPair(text)) continue;
    const look = (q.look ?? []).find(l => l.id === id);
    const d = look?.for;
    if (!d || given.some(x => x.id === d) || (q.decide ?? []).some(x => x.id === d && x.feedback)) continue;
    try {
      const r = withdraw(q, answers, d);
      if (r.kind === "decide") return { queue: r.queue, id: d, item: r.item, look: id, why: `the look ${id} needs work` };
    } catch { /* answered or off the queue already: nothing to withdraw */ }
  }
  return null;
}

/** Typed words whose last line reads "Images: ..." (T382): the line is dropped, so nothing reads it as images. */
const noImagesLine = (text) => text.replace(/(?:\n[ \t]*Images:[^\n]*)+$/, "").trim();

/**
 * The images sent with an answer (T396, after T382's Needs work): any decide, look or run answer takes them, as a
 * question does (images only, up to 4, our own attachments still on disk); a member's permission prompt doesn't (its
 * hook reads the words alone, nothing rings). Returns { images: absolute paths } (none: []) or { error }.
 */
export function answerImages(root, q, id, given) {
  if (given === undefined || (Array.isArray(given) && !given.length)) return { images: [] };
  if ((q.run ?? []).some(r => r.id === id && r.auto === "permission")) return { error: `A permission prompt takes no images (${id})` };
  const im = imagesFrom(root, given, "An answer");
  if (im.error) return { error: im.error };
  return { images: im.images.map(i => path.join(projectPaths(root).data, i)) };
}

/**
 * Writes the answers' images to decisions-answer-images.json (T396), beside the words, never in them, so `approves()`,
 * the merge guard and every other reader of decisions-answers.json read the words unchanged. `sent`: [id, images] for
 * the ids answered now (no images, or a withdrawal, drops the id's); an id whose answer has gone (cleared by
 * `ringmaster answer`, withdrawn, a release) is pruned at each write. Pruning is lazy: it runs only on a board answer, so
 * an entry whose answer was cleared elsewhere stays in the file until the board's next answer (readers go by the id).
 */
export function writeAnswerImages(p, answers, sent) {
  const was = readJson(p.answerImages, {});
  const kept = Object.fromEntries(Object.entries(was && typeof was === "object" ? was : {}).filter(([id, l]) => id in answers && Array.isArray(l)));
  for (const [id, images] of sent) { if (images.length && id in answers) kept[id] = images; else delete kept[id]; }
  if (Object.keys(kept).length || fs.existsSync(p.answerImages)) writeJson(p.answerImages, kept);
}

/** The feature a study's decision goes under in decided.md (T406): the one its card's newest line is under, else "Studies". */
export const studyFeature = (card, file) => featureOf(card ? [card] : [], file, "Studies");

/**
 * A study's outcome on the board (T406), on an open study in this board's list (not decided, not archived):
 * - Needs work: the designer's words (and images, T396, as an answer's) ring the PM as a `study` bell line, the round it
 *   goes back for counted in the board's outcomes (previews studyRound); the page is redone at the same address.
 * - Go ahead: decided, with a decided.md line under the study's feature (studyFeature), the designer's words if any; the
 *   board then offers New task with the study linked. No bell: the task, if made, rings as any.
 */
function studyOutcome(root, p, a) {
  const name = String(a.name ?? "");
  const { studies, studiesArchived, studiesDecided } = studiesOf(p);
  const st = studies.find(x => x.name === name);
  if (!st) return studiesDecided.some(x => x.name === name) ? `${name} is decided already` : studiesArchived.some(x => x.name === name) ? `${name} is archived: restore it first` : `no study ${name} on this board`;
  const words = String(a.text ?? "").trim(), was = a.kind === "study-drop" ? undefined : studyIdea(p, name);
  if (a.kind === "study-needs-work") {
    const long = tooLong("This answer", words, MAX.answer);
    if (long) return long;
    const im = imagesFrom(root, a.images, "An answer");
    if (im.error) return im.error;
    if (!words) return im.images.length ? "Images go with an answer: say what you see" : "Say what needs work";
    // another round goes on with its idea (T1027)
    let round;
    goesOn(p, was, `asked for another round of ${name}, on`, () => { round = studyRound(p.data, name); return ""; });
    // a project study (T400: `source`, its folder in the project) is redone in that folder: the board copies it on open, so
    // its address is the copy's (a full one, not the board's relative /api/study link) and the PM publishes nothing by hand
    const url = st.source ? previewUrl(name) : st.url;
    if (!workersPage(p, a)) bell(p, { kind: "study", name, title: st.title, text: words, url, round, ...(st.card ? { card: st.card } : {}), ...(st.source ? { source: st.source } : {}), ...(im.images.length ? { images: im.images.map(i => path.join(p.data, i)) } : {}) });
    return "";
  }
  const long = tooLong("This answer", words, MAX.answer);
  if (long) return long;
  // the ledger's id: S- and the study's name (a card's code reads none from it, so no look's notes are matched by it)
  record({ id: `S-${name}`, date: localIso().slice(0, 10), title: `Study: ${st.title.replace(/\s+/g, " ").replace(/ — /g, " - ")}`, answer: words ? `Go ahead: ${words.replace(/\s+/g, " ")}` : "Go ahead" }, studyFeature(st.card, p.ledger), undefined, p.ledger);
  // Go ahead on a study of an idea goes on with the idea, as Proceed does (T1027); one with a row of its own is decided
  return goesOn(p, was?.id === `study:${name}` ? undefined : was, `said Go ahead on ${name}, on`, () => { studyDecided(p.data, name, "go", words); return ""; });
}

/** The first message to a study with no chat (T1030), idea `it` with id `study:<name>`: it starts one, a Brainstorm that says
 *  it is on that study (`onStudy`), so the study, its cards and its look are the chat's from then (idea-links.mjs). What the
 *  designer pressed on it goes along: a Proceed's build is still its build. One put away is Active again with its cards back
 *  in Queued, as by any message (T1027). In one hold of the queue, as every pickup: a second tab's first message is refused,
 *  with where the chat is, and its words stay in the box. */
function studyChat(p, ids, it, id, a, marks) {
  const name = id.slice("study:".length), on = it ? "" : readState(p.project, { readOnly: true }).studyIdeas?.[name];
  if (on) return `This study is in ${on}’s chat now: send it there`;
  if (!it) return `no idea ${id} on this board`;
  if (it.dropped) return `${it.title} is dropped: it takes no messages`;
  const said = String(a.text ?? "").trim(), im = imagesFrom(p.project, a.images, "A message");
  if (im.error) return im.error;
  const text = [it.title, said].filter(Boolean).join("\n\n");
  const long = tooLong("This message", said, MAX_QUESTION) || tooLong("This message with the study’s name", text, MAX_QUESTION);
  if (long) return long;
  const { [id]: was = {}, ...others } = marks, asleep = sleeps(p, it, was);
  const q = addQuestion(p, ids, text, undefined, im.images, "", { brainstorm: true, onStudy: name });
  const { cards: held = [], ...rest } = asleep ? lifted(was, !!it.build) : was;
  const moved = rest.verdict ? adoptMark({ ...others, [id]: rest }, q.id, id) : { ...others, [q.id]: rest };
  writeJson(ideasFile(p), { ...moved, [q.id]: { ...moved[q.id], pickedUp: q.at, from: id, ...(rest.title ? { title: rest.title } : {}), ...(!asleep && held.length ? { cards: held } : {}) } });
  const back = asleep ? held : [];
  if (back.length) writeJson(p.next, [...list(p.next), ...back.map(c => ({ ...c, at: q.at }))]);
  const line = { kind: "question", id: q.id, text: q.text, brainstorm: true, ...ring(p, q) };
  toAnswer(p, line, { id: q.id, thread: q.id, text: asks(q), images: line.images ?? [], brainstorm: true });
  bell(p,
    { kind: "idea", id: q.id, how: "pickup", text: `The designer started a chat on the study ${it.title} (${id}): the idea is ${q.id} now.${back.length ? ` Back in Queued: ${back.map(c => c.id).join(", ")}.` : ""}`, ...(back.length ? { cards: back.map(c => c.id) } : {}) },
    ...back.map(c => ({ kind: "next", text: c.text, id: c.id, ...ring(p, c) })));
  return "";
}

/** The idea study `name` is on, or its own row; undefined for one that takes nothing but Pick up. */
function studyIdea(p, name) {
  const { ideas = [], studyIdeas = {} } = readState(p.project, { readOnly: true }), it = ideas.find(i => i.id === (studyIdeas[name] ?? `study:${name}`));
  return takes(p, it) ? it : undefined;
}

/** How long a run item's `verify` may take (T434), in seconds. */
export const VERIFY_SECS = 30;
/** How long after a failed first try a `verify` runs again (T1036), in ms: what it looks for can land after the press.
 *  RINGMASTER_VERIFY_AGAIN_MS shortens it in a test. */
export const VERIFY_AGAIN_MS = 60_000;
/** The most of a failed check's output line that goes into its bell line and incident (T434 review 1). */
const LINE_MAX = 200;
/** The verifies not settled yet (T434), the wait for a second try included, so a test (or a caller) can wait for them. */
const verifying = new Set();
export const verifiesSettled = () => Promise.all([...verifying]);
/** A run answer that says the step was done (T434): Done, bare or with notes ("Done: ran it twice"). */
const saysDone = (text) => /^done\b/i.test(String(text ?? "").trim());
/**
 * Runs run item `item`'s `verify` (T434, set by `ringmaster ask`) in the project folder, off the request path: the
 * answer is already recorded and the board's reply doesn't wait. Exit 0 says the step happened, and nothing more is
 * written. After a failure or a timeout (VERIFY_SECS; the whole process group is killed) it runs once more, `again` ms
 * later (T1036): only when that fails too does the PM hear (`run-verify-failed`, the second try's first line of output)
 * and is a `run-verify-failed` incident logged, so a change watching it counts it. The wait is a timer in this process:
 * a board restart inside it, or during a try, loses the check. Resolves to the last try's { ok, line }; never rejects.
 */
export function verifyRun(p, item, secs = VERIFY_SECS, again = Number(process.env.RINGMASTER_VERIFY_AGAIN_MS) || VERIFY_AGAIN_MS) {
  const run = (async () => {
    const first = await tryVerify(p, item, secs);
    if (first.ok) return first;
    await new Promise(res => setTimeout(res, again));
    const last = await tryVerify(p, item, secs);
    if (last.ok) return last;
    const text = `${item.id} answered Done, but its check failed: ${last.line}`;
    try { bell(p, { kind: "run-verify-failed", id: item.id, text, verify: item.verify }); } catch {}
    incident(p.data, "harness", text, "run-verify-failed");
    return last;
  })();
  verifying.add(run);
  run.finally(() => verifying.delete(run));
  return run;
}
/** One try of `item`'s `verify` (T434): { ok, line }, `line` its first line of output when it failed; never rejects. */
function tryVerify(p, item, secs) {
  return new Promise(resolve => {
    let out = "", timedOut = false, child;
    // a missing folder raises "error" and then "close": the first one settles it
    const fail = (raw) => resolve({ ok: false, line: raw.length > LINE_MAX ? `${raw.slice(0, LINE_MAX - 1)}…` : raw });
    try { child = spawn("sh", ["-c", `exec 2>&1\n${item.verify}`], { cwd: p.project, stdio: ["ignore", "pipe", "ignore"], detached: true }); }
    catch (e) { fail(`couldn't start it (${e instanceof Error ? e.message : e})`); return; }
    const take = (b) => { if (out.length < 4096) out += b; };
    child.stdout.on("data", take); // stderr joined to it, in order
    const timer = setTimeout(() => { timedOut = true; try { process.kill(-child.pid, "SIGKILL"); } catch {} }, secs * 1000);
    child.on("error", (e) => { clearTimeout(timer); fail(`couldn't start it (${e.message})`); });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0 && !timedOut) { resolve({ ok: true, line: "" }); return; }
      const first = out.split("\n").map(l => l.trim()).find(Boolean) ?? "";
      fail(timedOut ? `timed out after ${secs} s${first ? ` (${first})` : ""}` : first || (signal ? `killed by ${signal}` : `exit ${code}`));
    });
  });
}
/** Starts the verify of each run item answered Done among `given` ([id, text]) that has one (T434). */
function verifyDone(p, q, given) {
  for (const [id, text] of given) {
    const r = (q.run ?? []).find(x => x.id === id);
    if (r && typeof r.verify === "string" && r.verify.trim() && saysDone(text)) verifyRun(p, r);
  }
}

// Log only item identifiers and fixed reasons. Validation errors can contain
// arbitrary input (including attachment names), so never copy them to this log.
function press(root, p, a, designer, live, { signed, unsigned, lines } = {}) {
  const raw = a.kind === "answer" ? [a] : Array.isArray(a.answers) ? a.answers : [];
  const ids = raw.map(x => x?.id).filter(id => typeof id === "string" && /^[a-zA-Z0-9_.-]{1,128}$/.test(id));
  const press = randomUUID();
  const log = (status, reason, stage, more = {}) => {
    if (!ids.length) return false;
    try {
      addPress(p.data, { at: new Date().toISOString(), press, kind: a.kind, ids, status, reason, stage, ...more });
      return true;
    } catch { console.error("Could not record an answer press"); return false; }
  };
  // T803: the signature goes on the first row, so a press cut off half way still shows who made it. One that can't be
  // kept does nothing: its one-time number would still be good, and the same press could come again
  const kept = log("received", undefined, undefined, { ...(signed ? { signed } : {}), ...(unsigned ? { unsigned, lines } : {}) });
  if (signed && !kept) return "The board couldn't record this approval, so nothing was done: press it again";
  let result, stage, failure = "could not prepare the board";
  try {
    numberAll(p);
    failure = "could not lock the answer files";
    result = withAnswerLock(p.queue, () => {
      failure = "could not save the answer";
      // (theirs, from the board's page: an answer written down for them by a tool lifts nothing)
      const on = designer ? answeredIdeas(p, a) : [], at = new Date(Date.now() - 1).toISOString();
      const save = () => {
        const saved = saveAnswers(root, p, a, designer, live, reached => { stage = reached; }, signed);
        if (!saved.error) for (const { it, item } of on) wake(p, it, at, `answered ${item} in their own words, on`);
        return saved;
      };
      return on.length ? withQueueLock(p.data, save) : save();
    });
    if (result.error) {
      log("refused", result.reason);
      return result.error;
    }
  } catch (e) {
    if (stage) log("failed", stage === "answer saved" ? "could not save answer images" : "could not notify the PM", stage);
    else log("refused", failure);
    throw e;
  }
  log("accepted");
  verifyDone(p, result.q, result.given);
  answeredSort(p, result.q, result.given, designer);
  return "";
}

/** The decide option a designer's answer is (T782 back 3): `{ option }` when its text is one of the decide's own options,
 *  whole or with notes after a ": " (how the board sends a press), so a worker pick (pm-config.mjs workerDecide) reads
 *  the option the PM wrote and the designer pressed, never their own words. With it, the project the press was for and
 *  the card the decide's id names (`card`, none when it isn't on the board) as the page showed it: `rev`, the revision
 *  the page had (cardRevs below) and sent with the answer, gives `cardDigest`, and `decideChanged` when the decide isn't
 *  the one it showed. Never the stored card's digest: an edit between the look and the press would pass as seen (T782
 *  round 6). With no `rev` there is no cardDigest, and the answer stands but picks no worker. `question` (T885): the
 *  digest of the whole question as the page showed it, from `rev` too, which a rule's approval must match
 *  (knowledge-docs.mjs unapproved); none from a page older than it. `ruleDigest` (T895): on a Merge or Yes to a rule
 *  change's question, the digest of the rule and its old and new words, which its approval must match too; only when
 *  the page showed the whole question as it is now, the rule it names with it. */
export function pressed(q, id, text, p, rev) {
  const d = (q.decide ?? []).find(x => x.id === id);
  const o = pressedOption(d?.options, text);
  if (!o) return {};
  const card = p ? decideCard(id, { next: list(p.next), taken: list(p.taken), todo: list(p.todo) }) : null;
  const [, seen, asked, question] = /^([0-9a-f]{16})?\.([0-9a-f]{16})(?:\.([0-9a-f]{64}))?(?:\.[0-9a-f]{16})?$/.exec(typeof rev === "string" ? rev : "") ?? [];
  const ruleDigest = p && question === questionDigest(d) ? pressDigest(p, d, o) : "";
  return {
    option: o, ...(p ? { project: path.resolve(p.project) } : {}),
    ...(card ? { card: card.id, ...(seen ? { cardDigest: seen } : {}) } : {}),
    ...(question ? { question } : {}), ...(asked && asked !== shownRev(card, d).split(".")[1] ? { decideChanged: true } : {}),
    ...(ruleDigest ? { ruleDigest } : {}),
  };
}

/** The worker picked with a Make press (task or study), or { error }. */
function makePick(a, make, designer) {
  // Make a task normally inherits. Carry only a validated request pick
  // across the async answer. Fable remains exclusive to New task.
  let pick = make === "task" ? parsePick(a) : {};
  if (pick.error) return pick;
  if (pick.model && !designer) return { error: MODEL_ON_BOARD };
  if (designer && pick.agent) pick.agentBy = "designer";
  // (T782) a task or study option naming its worker ("Study: … [worker: codex gpt-6.3-astra]") is the designer's
  // pick when the designer presses it; a pick sent with the press wins. Fable stays New task's (parsePick refuses it)
  if (make !== "idea" && !pick.agent && !pick.model && typeof a.option === "string") {
    const w = workerOf(actionOf(a.option).words);
    if (w.error) return { error: w.error };
    if (w.agent && !designer) return { error: OPTION_WORKER_ON_BOARD };
    if (w.agent) {
      const named = parsePick({ agent: w.agent, model: w.model, effort: pick.effort });
      if (named.error) return named;
      pick = { ...named, agentBy: "designer", ...(named.model ? { modelBy: "designer" } : {}) };
    }
  }
  return pick;
}

/** What the action `a` approves (T803), as the board has its questions and cards now: { lines, changed } for touch()
 *  (press-touch.mjs). A refusal of the action itself is left to applying it. */
export function touchOf(root, a, keys = pressKeys()) {
  const p = projectPaths(root), none = { lines: [] };
  if (a?.kind === "confirm") return confirmLines(root, keys, a.items);
  if (a?.kind === "task") {
    const pick = parsePick({ agent: a.agent, model: a.model, effort: a.effort }, { designer: true });
    if (pick.error || !(pick.agent || pick.model)) return none;
    const from = fromRule(p, a, String(a.text ?? "").trim());
    return from.error ? none : { lines: [{ task: true, words: from.text, pick }] };
  }
  // (a study a discovery worker makes, T1042, is no build worker's: it has no pick to sign)
  if (a?.kind === "question" && (a.makeTask !== undefined || (a.makeStudy !== undefined && !askerOn(p)))) {
    const { error, agent, model, effort, agentBy, modelBy } = makePick(a, a.makeTask !== undefined ? "task" : "study", true);
    const on = list(p.questions).find(x => x.id === String(a.makeTask ?? a.makeStudy));
    if (error || !on || !(agentBy || modelBy)) return none;
    return { lines: [{ task: true, words: taskFrom(rootId(on)), pick: { ...(agent ? { agent } : {}), ...(model ? { model } : {}), ...(effort ? { effort } : {}) } }] };
  }
  const raw = a?.kind === "answer" ? [a] : a?.kind === "answers" && Array.isArray(a.answers) ? a.answers : [];
  if (!raw.length) return none;
  const q = readJson(p.queue, {});
  const answers = raw.map(x => ({ id: String(x?.id ?? ""), words: noImagesLine(String(x?.text ?? "").trim()), rev: x?.rev })).filter(x => !isHeld(root, q, x.id));
  const cards = { next: list(p.next), taken: list(p.taken), todo: list(p.todo) };
  const lines = touchLines(root, q, answers, id => decideCard(id, cards)), revs = shownRevs(q, cards, p.ledger);
  // no revision: nobody can say what was read. The tray's (T1011): all it sends, one that now approves nothing among them
  return { lines, changed: answers.some(x => x.rev !== revs[x.id] && (a.tray || lines.some(l => l.id === x.id))) };
}

/** Each decide's shown revision by its id (T782 round 6), for the board's state: the page sends it back with the answer.
 *  "<card digest>.<decide digest>.<question digest>" (T885), the first empty when its id names no open card. */
export const cardRevs = (decides, cards) => Object.fromEntries((Array.isArray(decides) ? decides : []).flatMap(d => {
  if (!d?.id) return [];
  const card = decideCard(d.id, cards), rev = shownRev(card, d);
  return [[d.id, `${card ? rev : rev.slice(rev.indexOf("."))}.${questionDigest(d)}`]];
}));

const SHOWS = ["screenshot", "target", "recording", "phone", "still", "link", "links", "noBefore", "reference", "relook", "concepts"];
/** cardRevs for all that can approve something (T803), for the board's state and touchOf: a decide's with all that is signed
 *  of it after it, the commit it would merge and the questions it replaces among them, and each look's and permission
 *  prompt's own. `ledger`: the project's decided.md. */
export function shownRevs(q, cards, ledger) {
  const items = (k) => (Array.isArray(q?.[k]) ? q[k] : []).filter(x => x?.id), revs = cardRevs(q?.decide, cards);
  const shown = (v) => crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);
  for (const d of items("decide")) { const at = stampOf(d, q); revs[d.id] += `.${shown([questionHash(d), at?.branch, at?.head, replacedBy(q, d, ledger)])}`; }
  // with what a look shows: its pictures, recording and links aren't signed, as a retake after main is merged in changes them
  for (const x of [...items("look"), ...items("run").filter(r => r.auto === "permission")]) { const at = stampOf(x, q); revs[x.id] = shown([questionHash(x), at?.branch, at?.head, ...SHOWS.map(k => x[k] ?? null)]); }
  return revs;
}

function saveAnswers(root, p, a, designer, live, reached, signed) {
  const refuse = (error, reason) => ({ error, reason });
  const onQueue = (q, id) => ["decide", "look", "run"].some(k => (q[k] ?? []).some(x => x.id === id));
  // a held report's item (T819) takes no answer: apply() turns its button into the action, one at a time
  switch (a?.kind) {
    case "answer": {
      const q = readJson(p.queue, {});
      if (!onQueue(q, a.id)) return refuse(`${a.id} isn't on the queue`, "item is no longer on the queue");
      if (isHeld(root, q, a.id)) return refuse("Press one of the item's buttons", "a held report takes no answer");
      const words = String(a.text ?? "").trim();
      const long = tooLong("This answer", words, MAX.answer);
      if (long) return refuse(long, "answer too long");
      const im = answerImages(root, q, a.id, a.images);
      if (im.error) return refuse(im.error, "invalid answer images");
      const text = noImagesLine(words);
      if (!text && im.images.length) return refuse("Images go with an answer: say what you see, or pick one", "images without an answer");
      const report = cardPress(root, p, q, a.id, text, { designer: live });
      if (report?.error) return refuse(report.error, "the report can't be made a card");
      // a report's card (T821) is made before the answer is saved: one that fails leaves the question open on the
      // designer's list, to press again, never answered with no card. It rings in the hold that queues it (T896: `next unqueue` tells the
      // designer's card by its bell line), so before the answer: the PM reads the answer with the card there
      if (report) withQueueLock(p.data, () => {
        const card = report.make();
        if (card) bell(p, { kind: "next", text: card.text, id: card.id });
      });
      const answers = readJson(p.answers, {});
      if (text) answers[a.id] = text; else delete answers[a.id];
      writeJson(p.answers, answers);
      reached("answer saved");
      writeAnswerImages(p, answers, [[a.id, im.images]]);
      reached("images saved");
      // a member's permission prompt is answered by its own hook (core/permission.mjs), not the PM: no ring
      if (!(q.run ?? []).some(r => r.id === a.id && r.auto === "permission")) bell(p, { kind: "answer", id: a.id, text, ...(im.images.length ? { images: im.images } : {}), ...(designer ? { designer: true, ...pressed(q, a.id, text, p, a.rev) } : {}), ...(signed ? { signed } : {}) });
      return { q, given: [[a.id, text]] };
    }
    case "answers": {
      // a look and the decide it's `for`, answered together: one write of decisions-answers.json, one ring
      const raw = Array.isArray(a.answers) ? a.answers : [];
      if (!raw.length) return refuse("no answers", "no answers");
      const q = readJson(p.queue, {});
      const given = [];
      for (const x of raw) {
        const id = String(x?.id ?? ""), words = String(x?.text ?? "").trim();
        if (!onQueue(q, id)) return refuse(`${id} isn't on the queue`, "item is no longer on the queue");
        if (isHeld(root, q, id)) return refuse("Answer a held report on its own", "a held report takes no answer");
        if (!words) return refuse(`an empty answer for ${id}`, "empty answer");
        const long = tooLong(`The answer for ${id}`, words, MAX.answer);
        if (long) return refuse(long, "answer too long");
        // each answer carries its own images (T396)
        const im = answerImages(root, q, id, x?.images);
        if (im.error) return refuse(im.error, "invalid answer images");
        const text = noImagesLine(words);
        if (!text) return refuse(`an empty answer for ${id}`, "empty answer");
        // the words as they are saved, their Images line gone
        const report = cardPress(root, p, q, id, text, { designer: live });
        if (report) return refuse(report.error ?? `Answer ${id} on its own`, "a report's decide is answered alone");
        given.push({ id, text, images: im.images, rev: x?.rev });
      }
      if (new Set(given.map(x => x.id)).size < given.length) return refuse("an item answered twice", "an item answered twice");
      const answers = readJson(p.answers, {});
      // the queue goes first, its withdrawal recorded at once (bell-cleared, the PM's log): a failure in the answers
      // write leaves the look unanswered and the withdrawal logged, never the decide up alone or gone unlogged
      const end = pairEnd(q, answers, given);
      if (end) {
        writeJson(p.queue, end.queue);
        recordWithdrawal({ state: stateFor(p.name), data: p.data }, end.id, end.item, end.why);
      }
      for (const { id, text } of given) answers[id] = text;
      writeJson(p.answers, answers);
      reached("answer saved");
      writeAnswerImages(p, answers, given.map(x => [x.id, x.images]));
      reached("images saved");
      // no ring for a permission prompt (T1011: one approved from the tray), as for one answered alone
      const rings = given.filter(({ id }) => !(q.run ?? []).some(r => r.id === id && r.auto === "permission"));
      if (rings.length) bell(p, ...rings.map(({ id, text, images, rev }) => ({ kind: "answer", id, text, ...(images.length ? { images } : {}), ...(end?.look === id ? { withdrew: end.id } : {}), ...(designer ? { designer: true, ...pressed(q, id, text, p, rev) } : {}), ...(signed ? { signed } : {}) })));
      return { q, given: given.map(x => [x.id, x.text]) };
    }
  }
}

/** Parks or drops an idea (`a`: the idea-park action; the case's note says what each does). `option` (T858): it comes from
 *  an answer's option, whose reason the designer read whole before pressing, so the typed box's length doesn't hold; and a
 *  dropped idea that an open card made Active again is settled anew. Returns "" or why it couldn't be. */
function parkIdea(p, ids, a, option = false, dry = false) {
  const id = String(a.id ?? "");
  if (a.how !== "later") return "Park it for later";
  const reason = String(a.reason ?? "").replace(/\s+/g, " ").trim();
  if (!option && reason.length > IDEA_REASON_MAX) return `A reason is one line of at most ${IDEA_REASON_MAX} characters (this one is ${reason.length})`;
  const now = ideaState(p, id), marks = marksFor(p, now), was = marks[id] ?? {};
  // a Brainstorm, or a question the designer asked (T639)
  const root = /^Q\d+$/.test(id) ? list(p.questions).find(q => q.id === id && ((q.brainstorm && !q.followUp && !q.dismissed) || isAsked(q))) : null;
  // a note a Brainstorm made is that idea's card, not an idea (T549)
  const note = !root && /^T\d+$/.test(id) && noteIsIdea(p, id, marks) ? list(p.todo).find(t => t.id === id) : null;
  const study = !root && !note && id.startsWith("study:") ? Object.values(studiesOf(p)).flat().find(x => x.name === id.slice(6)) : null;
  if (!root && !note && !study) return `no idea ${id} on this board`;
  // one rule for all three (T549, parkRefusal; the page's apply.mjs reads the same), by where the idea is now: an Active one
  // takes both, whatever its chat, its study or an earlier Park says (T1027)
  const word = root ? doneWord(root) : study ? (study.decided ? "decided" : study.archived ? "archived" : "") : "";
  const refused = parkRefusal({ id, state: now?.state, dropped: !!now?.dropped, done: word, aside: !!now?.aside }, "later");
  if (refused) return refused;
  if (a.summarize === true) {
    if (!root) return "Only a Brainstorm's idea can be summarized to a doc";
    const r = addSummary(p, ids, id, undefined, dry);
    if (r.error || dry) return r.error ?? "";
    const line = { kind: "question", id: r.q.id, text: r.ring, makeConcept: r.q.makeConcept, ...ring(p, { images: r.root.images }) };
    toAnswer(p, line, { id: r.q.id, thread: r.root.id, text: r.short, ...seededJob(p, r.root, r.plain, r.ring, r.q.id), brainstorm: true });
  }
  if (dry) return "";
  const at = new Date().toISOString(), title = String((root ?? note)?.text ?? study?.title ?? id).split("\n")[0];
  const queued = root || study ? queuedOf(p, now?.cards ?? []) : [];
  // an earlier pick-up's `seed` stays
  // until the next one: a Parked idea still takes messages (T858), and a fresh session never gets the chat before it
  const { pickedUp: _p, parked: _k, dropped: _d, done: _e, verdict: _v, ...rest } = was;
  const cards = shelve(p, was, queued);
  writeJson(ideasFile(p), { ...marks, [id]: { ...rest, parked: { at, ...(reason ? { reason } : {}) }, ...(cards.length ? { cards } : {}) } });
  if (root) actedOn(p, id, at);
  bell(p, ...asideLines(p, { id, title, reason, queued }));
  return "";
}
/** `queued` cards out of Queued: the cards idea mark `was` then holds, its earlier ones first. */
function shelve(p, was, queued) {
  if (queued.length) writeJson(p.next, list(p.next).filter(t => !queued.some(c => c.id === t.id)));
  return [...(was.cards ?? []).filter(c => !queued.some(x => x.id === c.id)), ...queued.map(c => unhold({ ...c }))];
}
/** The PM's lines for an idea put aside: what happened, whole (`more`: said after the reason), and each card that left Queued. */
function asideLines(p, { id, title, reason, queued, more = "" }) {
  const left = queued.length ? ` Its queued ${queued.length === 1 ? "card" : "cards"} ${queued.map(c => c.id).join(", ")} left Queued and ${queued.length === 1 ? "stays" : "stay"} on the idea; don't start ${queued.length === 1 ? "it" : "them"}.` : "";
  return [
    { kind: "idea", id, how: "later", text: `The designer parked the idea ${id} (${title})${reason ? `: ${reason}` : ""}.${more}${left} Cards of it already in progress finish.`, ...(queued.length ? { cards: queued.map(c => c.id) } : {}) },
    ...queued.map(c => ({ kind: "cancel", text: c.text, whose: "PM", id: c.id, project: path.resolve(p.project) })),
  ];
}

/** Look `id`'s ledger line that says `was`, and no other line under that ID, as `change` makes it ("": gone), and the lines
 *  it superseded (`reopen`) open again. False with no such line, nothing written. */
function amendLine(p, id, was, change, reopen = []) {
  const mine = (e) => e.id === id && e.answer === was, sections = readLedger(p.ledger), s = sections.findLast(x => x.entries.some(mine));
  if (!s) return false;
  const i = s.entries.findLastIndex(mine);
  s.entries.splice(i, 1, ...(change ? [{ ...s.entries[i], answer: change }] : []));
  const again = (e) => reopen.some(r => (r.id ? r.id === e.id && r.answer === e.answer : r === e.id));
  for (const e of sections.flatMap(x => x.entries)) if (e.supersededBy === id && again(e)) delete e.supersededBy;
  writeLedger(sections.filter(x => x.entries.length), p.ledger);
  return true;
}
const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/** Study `name`'s outcome and archive now, to tell whether anything changed them since a verdict (not Drop's why). */
const studyStamp = (p, name) => { const o = readOutcomes(p.data)[name]; return [o?.rounds, o?.decided?.how, o?.decided?.at, readArchived(p.data)[name]].join("|"); };
/** A verdict, its Change and Done are the designer's own press (T867, T1027): refused without the board page's key. */
const VERDICT_ON_BOARD = "Only the designer gives or changes a verdict, on the board";
const GUIDE_ON_BOARD = "Only the designer queues or discards a build guide, on the board";
const DONE_ON_BOARD = "Only the designer's Done ends an idea, on the board";

/** The ledger's IDs of the Refines given on study `name`, of verdict `v` and those before it. */
const refinesOf = (v, name) => { const all = []; for (let x = v; x; x = x.before?.verdict) if (x.how === "refine" && x.study === name) all.push(x.look?.id ?? `S-${name}`); return all; };

/** An open study of idea `it` with no look up (T1030), as ideaVerdict reads a prototype; undefined when it isn't one. For
 *  Refine an approved one too, `shut`: another round of it, asked after it was settled or its work shipped. */
function lookless(p, state, it, name, how) {
  const all = studiesOf(p), open = all.studies.find(s => s.name === name), shut = !open && how === "refine" ? all.studiesDecided.find(s => s.name === name && s.decided?.how === "go") : undefined;
  const st = open ?? shut, up = [it.prototype, ...(it.prototypes ?? [])].some(x => x?.study === name && x.look);
  return st && !up && (state.studyIdeas?.[name] ?? `study:${name}`) === it.id ? { study: name, title: st.title, url: st.source ? previewUrl(name) : st.url, ...(shut ? { shut: true } : {}) } : undefined;
}

/** The designer's verdict on an idea's prototype (T867), in one press: its look (`a.look`, the one the page showed) leaves
 *  the queue as an answered one does, with one line in the ledger, and the idea goes on, back or aside. A study with no look
 *  up (`a.study`) takes Approve and Refine, its line under S- and its name as studyOutcome's is (T1030). Everything Change
 *  needs to undo it is in the idea's mark (idea-extras.mjs). Returns "" or why not. */
function ideaVerdict(root, p, a, dry = false) {
  const id = String(a.id ?? ""), how = typeof a.verdict === "string" && Object.hasOwn(VERDICTS, a.verdict) ? a.verdict : "", aside = how === "park";
  if (!how) return "Approve, Refine, Proceed or Park";
  const state = readState(p.project, { readOnly: true }), it = (state.ideas ?? []).find(i => i.id === id);
  if (!it) return `no idea ${id} on this board`;
  const bare = !a.look && ["approve", "refine"].includes(how) && a.study ? lookless(p, state, it, String(a.study), how) : undefined;
  if (!a.look && a.study && !bare) return `${a.study} isn't an open study of ${id} with no look up: look again`;
  const proto = bare ?? (a.look && [it.prototype, ...(it.prototypes ?? [])].find(x => x?.look === a.look));
  if (!proto) return `${a.look || "That look"} isn't ${id}'s open prototype: look again`;
  const words = aside ? oneLine(a.text) : noImagesLine(String(a.text ?? "").trim());
  if (how === "refine" && !words) return "Say what to change";
  if (aside && words.length > IDEA_REASON_MAX) return `A reason is one line of at most ${IDEA_REASON_MAX} characters (this one is ${words.length})`;
  const long = tooLong("This answer", words, MAX.answer);
  if (long) return long;
  const im = aside ? { images: [] } : imagesFrom(root, a.images, "An answer");
  if (im.error) return im.error;
  const images = im.images.map(i => path.join(p.data, i));
  const q = readJson(p.queue, {}), given = readJson(p.answers, {}), look = bare ? undefined : (q.look ?? []).find(l => l.id === a.look);
  if (!bare && (!look || look.id in given)) return `${a.look} isn't ${id}'s open prototype: look again`;
  const decide = look?.for && (q.decide ?? []).find(d => d.id === look.for && !(d.id in given) && !d.feedback);
  const st = Object.values(studiesOf(p)).flat().find(s => s.name === proto.study);
  const at = new Date().toISOString(), marks = marksFor(p, it), was = marks[id] ?? {}, moved = aside ? queuedOf(p, it.cards) : [];
  const outcome = readOutcomes(p.data)[proto.study], archived = readArchived(p.data)[proto.study];

  if (dry) return "";
  // the ledger: Refine's is the look note its next round answers, as a Needs work's is
  const line = how === "refine" ? `Needs work: ${lineWords(words)}` : `${VERDICTS[how]}${words ? `: ${lineWords(words)}` : ""}`, said = `${line}${images.length ? ` · Images: ${images.join(", ")}` : ""}`;
  const go = how === "approve" || how === "proceed", ref = look?.id ?? `S-${proto.study}`;
  // Approve answers the notes that are open: those its look says it does, or with none up those of this study's own Refines
  const answers = !go ? [] : look ? (Array.isArray(look.answering) ? look.answering : []) : [ref, ...refinesOf(was.verdict, proto.study)];
  const closed = readLedger(p.ledger).flatMap(s => s.entries).filter(e => answers.includes(e.id) && needsWork(e) && !e.supersededBy).map(e => ({ id: e.id, answer: e.answer }));
  if (closed.length) supersede(answers, ref, p.ledger, needsWork); // before its own line, which can be under the same ID
  record({ id: ref, date: localIso().slice(0, 10), title: oneLine(look ? look.title ?? look.what : `Study: ${proto.title}`).replace(/ — /g, " - "), answer: said, ...(how === "refine" ? { look: true } : {}) },
    look?.feature ?? studyFeature(st?.card, p.ledger), undefined, p.ledger);
  // the study's own outcome, as its card shows it
  let round;
  if (how === "refine") {
    round = studyRound(p.data, proto.study, { reopen: !!proto.shut });
    if (proto.shut && archived) archiveStudy(p.data, proto.study, false); // open again, so not put away; Change puts it back
  }
  else if (go && !outcome?.decided) studyDecided(p.data, proto.study, "go", words, { at });
  const verdict = {
    how, at, ...(how === "proceed" ? { own: it.cards.filter(c => !list(p.next).some(t => t.id === c)) } : {}), study: proto.study, left: studyStamp(p, proto.study), title: proto.title, url: proto.url, ...(words ? { words } : {}), ...(look ? { look } : {}), ...(decide ? { decide } : {}), cards: it.cards,
    ...(moved.length ? { moved, order: list(p.next).map(t => t.id) } : {}), ...(outcome ? { outcome } : {}), ...(archived ? { archived } : {}), line: said, ...(closed.length ? { closed } : {}),
  };
  // Refine and Proceed go on with an idea put aside (T1027): the cards its Park took out of Queued are back there. Approve
  // starts nothing (T1030): the idea stays where it was put, its cards out, until a Pick up, a Refine or a message
  const back = !aside && how !== "approve" && (was.parked || was.dropped) ? was.cards ?? [] : [];
  if (back.length) {
    writeJson(p.next, [...list(p.next), ...back.map(c => ({ ...c, at }))]);
    verdict.returned = back.map(c => c.id);
  }
  writeJson(ideasFile(p), { ...marks, [id]: giveVerdict(was, verdict, back.length ? [] : shelve(p, was, moved)) });
  if (aside) actedOn(p, id, at); // as parkIdea does (T1048)
  // its look leaves For you, and the question paired with it, which nobody answered
  if (decide) q.decide = q.decide.filter(d => d.id !== decide.id);
  if (look) offBoard({ queue: p.queue, answers: p.answers, answerImages: p.answerImages, state: stateFor(p.name), project: p.project }, q, given, "look", look.id);
  if (decide) recordWithdrawal({ state: stateFor(p.name), data: p.data }, decide.id, decide, `${VERDICTS[how]} on ${look.id}`);
  if (look) append(p.data, () => ({ kind: "answered", id: look.id, code: codeOf(look) ?? st?.card ?? null, asked: look.asked ?? null, answered: at, cleared: at, merge: false, rec: null, tag: null, approved: go }));

  const pair = decide ? ` ${decide.id} went with its look, unanswered: ask it again only if the plan needs it.` : "";
  const pics = images.length ? { images } : {};
  if (how === "refine" && workersPage(p, a)) { /* its worker makes the next round (nextRound), so the PM has nothing to do */ }
  else if (how === "refine") bell(p, { kind: "study", name: proto.study, title: proto.title, text: words, url: st?.source ? previewUrl(proto.study) : proto.url, round, ...(st?.card ? { card: st.card } : {}), ...(st?.source ? { source: st.source } : {}), ...pics });
  else if (aside) bell(p, ...asideLines(p, { id, title: it.title, reason: words, queued: moved, more: ` It was their verdict on its prototype (${look.id}, cleared).${pair}` }));
  else if (how === "approve") bell(p, { kind: "idea", id, how, text: `The designer said Approve on a study of the idea ${id} (${it.title}): ${proto.title}, ${proto.url}. ${look ? `${look.id} is cleared and in the ledger` : `It is in the ledger as ${ref}`}.${words ? ` Their words: ${words}` : ""}${images.length ? ` Images: ${images.join(", ")}` : ""}${pair} Nothing starts from it: write no plan, queue no card and don't ask what comes next. ${was.parked ? `${id} stays Parked, its cards out of Queued.` : "The idea goes on in its chat."}` });
  else bell(p, { kind: "idea", id, how, text: `The designer said Proceed on the prototype of the idea ${id} (${it.title}): ${proto.title}, ${proto.url}. ${look.id} is cleared and in the ledger.${words ? ` Their words: ${words}` : ""}${images.length ? ` Images: ${images.join(", ")}` : ""}${pair} Write its plan now and don't ask what comes next: Proceed is the go for the plan, not for a merge. Queue each build card with ringmaster next add "<text>" --category <name> --idea ${id}, which links it back to the idea.` });
  if (back.length) bell(p, ...back.map(c => ({ kind: "next", text: c.text, id: c.id, ...ring(p, c) })));
  return "";
}

/** The guide a press names (T1030): { it, guide, answer } of the turn `a.on` in idea `a.id`'s chat, or { error }. Its words must be
 *  those the page showed (`a.digest`), so nobody queues or discards what they haven't seen. */
function guideAt(p, a) {
  const id = String(a.id ?? ""), chat = ideaRoot(p, id), turn = chat && [chat, ...(chat.thread ?? [])].find(t => t.id === a.on), guide = turn?.answer?.guide;
  if (!guide) return { error: `no build guide at ${a.on || "that message"} in ${id || "that idea"}` };
  if (guide.discarded) return { error: "This build guide was discarded" };
  if (!a.digest || guide.digest !== a.digest) return { error: "This build guide has changed since your page showed it: read it again" };
  return { chat, guide, answer: turn.answer };
}

/** Queue on a build guide (T1030): the designer's go for its cards, handed to the PM whole, once. What is kept is that these
 *  words were queued, by their digest and never the words, in the idea's mark; the check for it and its write are in one hold
 *  of the queue's lock, so two tabs, or the phone and the board, make one. One changed since goes as what changed. An idea put
 *  aside is Active again by it. Approves no merge and no release. Returns "" or why not. */
function guideQueue(p, a) {
  const { chat, guide, answer, error } = guideAt(p, a), id = String(a.id ?? "");
  if (error) return error;
  if (guide.queued) return "";
  const it = ideaState(p, id);
  if (!it || (it.dropped && it.state === "done")) return `${id} is dropped: nothing is queued from it`;
  if (newestGuide(chat)?.on !== a.on) return "There is a newer build guide in this chat: queue that one";
  return goesOn(p, it, "queued a build guide on", () => {
    const marks = marksFor(p, it), mark = marks[id] ?? {}, before = mark.guides?.at(-1);
    const own = it.cards.filter(c => !list(p.next).some(t => t.id === c));
    writeJson(ideasFile(p), { ...marks, [id]: { ...mark, guides: [...(mark.guides ?? []), { on: a.on, digest: guide.digest, at: new Date().toISOString(), own }] } });
    const was = before && [chat, ...(chat.thread ?? [])].find(t => t.id === before.on)?.answer, made = before ? it.guideBuild?.cards ?? [] : [];
    const how = `with ringmaster next add '<text>' --category <name> --idea ${id}`;
    const go = `The press is the go for its cards: don't ask again, and it approves no merge and no release.`;
    bell(p, { kind: "idea", id, how: "guide", on: a.on, text: before
      ? `The designer queued a changed build guide on the idea ${id} (${it.title}). ${go} Its cards so far: ${made.join(", ") || "none"}. Compare the two and do only what changed: write each new card ${how}, and change or take back one that no longer holds. Never write again what is there already.\n\nThe guide queued before:\n${guideText(was)}\n\nThe guide now:\n${guideText(answer)}`
      : `The designer queued a build guide on the idea ${id} (${it.title}). ${go} Write its cards now, each ${how}, in the order they should be built. Check first that you haven't already: this line can reach you twice. The guide says what is wanted and what done means; how to build it is yours to plan.\n\n${guideText(answer)}` });
    return "";
  });
}

/** Discard on a build guide (T1030): its words leave the chat for good, a line in their place. Not one that is queued, whose
 *  cards are made from it. Under the asker's lock, since the answers are its file, and the queue's inside it, as Queue holds. */
const guideDiscard = (p, a) => withAskerLock(p, () => withQueueLock(p.data, () => {
  const { guide, error } = guideAt(p, a);
  if (error) return error;
  if (guide.queued) return "This build guide is queued, so it can't be discarded";
  const answers = readJson(p.questionAnswers, {});
  const now = { ...answers, [a.on]: withoutGuide(answers[a.on], new Date().toISOString()) }, id = String(a.id ?? "");
  writeJson(p.questionAnswers, now);
  // the one in the idea's folder (T1042) goes too, or is the one before it again
  keepGuide(p, id);
  return "";
}));
/** Puts idea `id`'s newest build guide in its folder, or takes away the one there when it has none. */
function keepGuide(p, id) {
  const answers = readJson(p.questionAnswers, {}), left = list(p.questions).filter(q => rootId(q) === id && guideText(answers[q.id])).sort((x, y) => Date.parse(x.at) - Date.parse(y.at)).at(-1);
  try { writeGuide(p, id, left ? guideText(answers[left.id]) : ""); } catch (e) { console.error(`board: ${id}'s guide in its folder wasn't changed: ${e.message}`); }
}

/** Joins idea `from` to `into`, or the decide `from` to it (T1031, idea-join.mjs), for `by`: the designer's press or the PM's
 *  command. { join, turned?, aside } or { error }; `aside`: the cards that stay out of Queued. */
export function joinPress(p, from, into, by) {
  const r = withAskerLock(p, () => withQueueLock(p.data, () => {
    const plan = planJoin(p, readState(p.project, { readOnly: true }), from, into);
    if (plan.error) return plan;
    const join = joinIdeas(p, plan, by);
    if (join.kind === "chat") keepGuide(p, join.into);
    return { join, ...(plan.turned ? { turned: true } : {}), aside: shelvedOf(marksOf(p)[join.into]).map(c => c.id) };
  }));
  // (it takes the asker's lock itself; the next turn is sent the chat as it is now)
  if (r.join?.kind === "chat") dropSession(p, r.join.into);
  return r;
}
/** Takes back the newest join of idea `id`: { join } or { error }. */
export function unjoinPress(p, id) {
  const r = withAskerLock(p, () => withQueueLock(p.data, () => {
    const at = topOf(joinsOf(p), String(id ?? "")), it = ideaState(p, at);
    if (!it) return { error: `no idea ${id} on this board` };
    const { join, error } = lastJoin(p, it);
    if (error || !join) return { error: error ?? `nothing was joined to ${at}` };
    if (it.dropped || dropping(p, at)) return { error: `${at} is being dropped` };
    splitIdeas(p, join);
    if (join.kind === "chat") { keepGuide(p, join.into); keepGuide(p, join.from); }
    return { join };
  }));
  if (r.join?.kind === "chat") dropSession(p, r.join.into);
  return r;
}

/** The designer's Done (T1027), which alone ends an idea: its mark, whatever is still going on. A queued card stays queued and
 *  one in progress finishes (`cards`: those then), a look or decide that waits stays in For you (`items`: each that names it
 *  or a card of it, whichever idea it is listed under), a card its chat is being asked for is made (`makes`: those turns),
 *  and none of them brings it back; what comes after does (ideas.mjs cameSince). One that is Done already stays as it is.
 *  Rings nobody: nothing waited on it. Returns "" or why not. */
function ideaDone(p, id, dry = false) {
  const state = readState(p.project, { readOnly: true }), it = (state.ideas ?? []).find(i => i.id === id), marks = marksFor(p, it);
  if (!it || it.of) return `no idea ${id} on this board`;
  if (it.state === "done" && !it.aside) return it.dropped ? `${id} is dropped already` : "";
  if (dry) return "";
  const cards = [...list(p.next), ...list(p.taken).filter(t => !t.finished && !t.closed)].map(t => t.id).filter(c => it.cards.includes(c));
  const waiting = ["look", "decide"].flatMap(kind => state.queue?.[kind] ?? []).filter(x => state.itemIdea?.[x.id] === id || [id, ...it.cards].some(c => namesIdea(x, c)));
  const items = [...new Set([...waiting.map(x => x.id), it.prototype?.look, ...(it.prototypes ?? []).map(x => x.look), it.needs?.id])].filter(Boolean);
  const makes = pendingMakes(p, id);
  const { pickedUp: _p, ...rest } = lifted(marks[id] ?? {}, !!it.build);
  writeJson(ideasFile(p), { ...marks, [id]: { ...rest, done: { at: new Date().toISOString(), ...(cards.length ? { cards } : {}), ...(items.length ? { items } : {}), ...(makes.length ? { makes } : {}) } } });
  if (it.from === "question") actedOn(p, id);
  return "";
}

/** Takes back idea `id`'s latest verdict (T867): its line, its look and the question that went with it, the study's outcome
 *  and the cards that left Queued, all as they were. Refused once the PM has started on it (verdictLocked). One
 *  Reviewed by the rule before T1027 (`reviewed`, on an old page's press too) isn't changed: Pick up goes on with it. */
function ideaChange(p, id, reviewed, dry = false) {
  const it = ideaState(p, id), marks = marksFor(p, it), v = marks[id]?.verdict;
  if (!it) return `no idea ${id} on this board`;
  if (!v) return `${id} has no verdict to change`;
  if (reviewed || v.reviewed) return `${id} is done: pick it up to go on with it`;
  if (it.prototype?.verdict?.locked) return it.prototype.verdict.locked;
  // nothing put back over what came since: the study's own outcome, or another item under the look's or the question's ID
  if (studyStamp(p, v.study) !== v.left) return `${v.study} has changed since: its own card has its newest outcome`;
  const q = readJson(p.queue, {}), up = Object.values(q).filter(Array.isArray).flat();
  const ref = v.look?.id ?? `S-${v.study}`; // a study with no look up (T1030)
  const taken = [v.look?.id, v.decide?.id].find(x => x && up.some(y => y?.id === x));
  if (taken) return `${taken} is on the board again: answer that one`;
  if (dry) return "";
  const at = new Date().toISOString(), state = stateFor(p.name), back = v.moved ?? [];
  const mark = dropVerdict(marks[id], list(p.next)), { [id]: _was, ...others } = marks;
  if (!amendLine(p, ref, v.line, "", v.closed)) return `${ref}'s line in the ledger isn't this verdict's any more: it stands`;
  restoreStudy(p.data, v.study, v.outcome, v.archived);
  // a look whose question didn't go with it (answered, or gone some other way) comes back on its own: that ID may be another's now
  const { for: _f, ...alone } = v.look ?? {};
  // on the queue as it was; its wait counts from now, so the metrics never count the first one twice. One that waited when the
  // idea was parked keeps when it was first asked (`askedFirst`), so it doesn't bring the idea back from that Park (T1026)
  const first = x => x.askedFirst ?? x.asked, waited = x => mark.parked && !askedAfter(x, mark.parked.at);
  const again = (l, x) => (x ? [...(l ?? []), { ...x, ...(x.asked ? { asked: at, ...(waited(x) ? { askedFirst: first(x) } : {}) } : {}) }] : l ?? []);
  if (v.look) writeJson(p.queue, { ...q, look: again(q.look, v.decide ? v.look : alone), decide: again(q.decide, v.decide) });
  // a new answer to them rings again
  const quiet = readJson(`${state}/bell-cleared.json`, []);
  if (v.look) writeState(state, "bell-cleared.json", (Array.isArray(quiet) ? quiet : []).filter(x => x !== v.look.id && x !== v.decide?.id));
  // each card before the first one that came after it, as Queued was at the press
  const out = list(p.next).filter(t => v.returned?.includes(t.id)), queued = list(p.next).filter(t => !v.returned?.includes(t.id));
  for (const c of [...back].reverse()) {
    if (queued.some(t => t.id === c.id)) continue;
    const after = v.order.slice(v.order.indexOf(c.id) + 1), i = queued.findIndex(t => after.includes(t.id));
    queued.splice(i < 0 ? queued.length : i, 0, c);
  }
  if (back.length || out.length) writeJson(p.next, queued);
  writeJson(ideasFile(p), Object.keys(mark).length ? { ...marks, [id]: mark } : others);
  bell(p,
    { kind: "idea", id, how: "change", text: `The designer took back ${VERDICTS[v.how]} on the idea ${id} (${it.title}): ${v.look ? `its look ${v.look.id}${v.decide ? ` and ${v.decide.id}` : ""} is up for them again` : `the study ${v.title} is open again`}. Stop anything you began on it and wait for their new verdict.${back.length ? ` Back in Queued: ${back.map(c => c.id).join(", ")}.` : ""}${out.length ? ` Out of Queued again, as the idea was put aside: ${out.map(c => c.id).join(", ")}.` : ""}`, ...(back.length ? { cards: back.map(c => c.id) } : {}) },
    ...out.map(c => ({ kind: "cancel", text: c.text, whose: "PM", id: c.id, project: path.resolve(p.project) })),
    ...back.map(c => ({ kind: "next", text: c.text, id: c.id, ...ring(p, c) })));
  return "";
}

/** A feedback report's action. Send to Discovery's new idea (T821) is answered as any brainstorm the designer starts: by the
 *  asker, else the PM. A parked idea takes no more reports: nobody would see them there. */
const onReport = (root, p, a, designer) => feedbackAct(root, p, a, {
  designer, open: (id) => ideaState(p, id)?.state === "active",
  began: (q) => toAnswer(p, { kind: "question", id: q.id, text: q.text, brainstorm: true }, { id: q.id, thread: q.id, text: asks(q), images: [], brainstorm: true }),
});

/** The presses that change next.json, taken.json or todo.json: each runs whole in one hold of the queue's lock (T896), so
 *  a move between two of them is one change. A verdict and its Change take it inside the answer lock; a report's card, a
 *  Make's and the numbers take it where they write (queueCard, settleIdeas, numberAll). Close on a brainstorm writes none of
 *  the three: it's here so that its check for a verdict and its write over one are in the hold a verdict is given in.
 *  And those that write a chat or an idea's mark (questions.json, ideas.json): ringmaster idea join writes both from a
 *  process of its own in one hold of it (T1031), and either could else write over the other. Two take the asker's lock too,
 *  which comes first, so they take this one only where they write: a card's chat read, and a side thread removed. Dismiss
 *  takes it itself, once it knows of a worker to stop (withQueueLock says why that order is safe). */
const QUEUE_KINDS = new Set(["question", "question-done", "question-archive", "question-unarchive", "brainstorm-pick", "brainstorm-review", "brainstorm-raise", "idea-keep", "idea-unkeep", "idea-side", "idea-side-say", "idea-side-back", "brainstorm-close", "todo", "task", "drop", "start", "queue", "edit", "unqueue", "nudge", "category", "idea-park", "idea-option", "idea-pickup", "question-idea", "idea-model", "idea-rename"]);

/** Whether action `a` starts a discovery worker (pressStudy), whose record is written under the asker's lock: no chat is. */
const startsWork = (p, a) => a.kind === "question" && a.makeStudy !== undefined && a.makeIdea === undefined && a.makeTask === undefined && askerOn(p);

/** Whether action `a` puts its idea aside or ends it. */
const shuts = (a, designer) => a?.kind === "idea-park" ? a.how === "later" : a?.kind === "idea-option" ? ["park", ...(designer ? ["decided"] : [])].includes(actionOf(String(a.option ?? "")).kind)
  : designer && (a?.kind === "idea-verdict" ? a.verdict === "park" : ["idea-done", "idea-reviewed", "brainstorm-close"].includes(a?.kind));
/** An idea's older actions end a verdict on it, so then they need the page's key as it does (T867), one given on a study
 *  before it joined the idea too (T1026). True when `a` does and didn't come with it. */
const endsVerdict = (p, a, designer) => !designer && ["idea-park", "idea-option", "idea-pickup"].includes(a?.kind) && !!(marksOf(p)[String(a.id ?? "")]?.verdict || ideaState(p, String(a.id ?? ""))?.prototype?.verdict);
/** Park or Done of idea `id` by `press` (T1042): what a discovery worker is making of it is stopped first, or nothing is done
 *  and the reason said; after it, and only then, the idea's folder is saved in git. Outside the queue's lock, as a run's
 *  record is changed under the asker's. */
function shutting(p, id, press) {
  const stop = () => stopFor(p, id, "The idea was put aside.");
  // (a press that is refused stops nothing: it is checked whole before anything is stopped)
  const refused = runsOf(p).some(r => chatOf(r) === id && isLive(r)) ? press(true) : "", stuck = refused ? "" : ideaState(p, id)?.state === "active" ? stop() : "";
  const no = refused || (stuck ? `${stuck}. Nothing was changed` : press());
  if (no) return no;
  // (an answer that was handing one over just then)
  stop();
  try { for (const one of idsOn(joinsOf(p), id)) saveIdea(p, one); } catch (e) {
    console.error(`board: ${id}'s folder couldn't be saved:`, e);
    incident(p.data, "harness", `${id} was put aside, but its folder couldn't be saved in git: ${e.message}. The files are all in it; the next Park or Done saves them.`);
  }
  return "";
}
/** Another round of page `name` of idea `idea` by the worker that made it (T1042), once `press` has kept the designer's Refine;
 *  `words` are theirs. Outside every lock, as a run's record is changed under the asker's. */
function nextRound(root, p, { idea, name, words, images }, press) {
  const was = runsOf(p).findLast(r => r.name === name && chatOf(r) === idea);
  if (isLive(was)) return "Its next round is being made already: stop it first, or wait for it";
  const no = press();
  if (no) return no;
  const got = startWork(p, { idea, ask: `R-${name}-${new Date().toISOString()}`, kind: was.kind, title: was.title, words: `${String(words ?? "").trim()}${attachmentLines(imagesFrom(root, images, "An answer").images)}`, name });
  return got.no ? `Your words are kept, but the next round didn't start. ${got.no}` : "";
}
/** The page a Refine `a` names, when a discovery worker made it and can go on with it; else null, and the PM is rung as before. */
export function workersPage(p, a) {
  const name = a?.kind === "study-needs-work" ? String(a.name ?? "") : a?.kind === "idea-verdict" && a.verdict === "refine" ? String(a.study ?? "") : "";
  const run = name && askerOn(p) && runsOf(p).findLast(r => r.name === name);
  return run ? { idea: chatOf(run), name, words: a.text, images: a.images } : null;
}
/** A `Study:` option, or Make a study (T1042): a discovery worker makes it and it arrives in that chat; no card. */
function pressStudy(p, a) {
  const at = new Date().toISOString(), option = typeof a.option === "string" ? a.option : "", from = String(a.makeStudy);
  const got = studyAsk(p, from, option, at);
  if (got.error) return got.error;
  const was = ideaState(p, got.root.id);
  if (was && !takes(p, was)) return `${got.root.id} is dropped: nothing is made from it`;
  goesOn(p, was, "asked for a study from", () => "");
  const { root, ...ask } = got, r = startWork(p, { idea: root.id, ...ask, option, again: true });
  if (r.no) return r.no;
  // (it is being made whether or not this can be written: a busy queue leaves the answer in For you, to dismiss)
  try { withQueueLock(p.data, () => actedOn(p, root.id)); } catch (e) { if (!(e instanceof QueueBusy)) throw e; }
  return "";
}

/** Applies one action (applyOne) and returns its refusal, or "" when done; a queue held too long is one, and a state folder
 *  that can't be used (stateRefusal), with nothing written. */
export function apply(root, a, how = {}) {
  const no = stateRefusal(root);
  if (no) return no;
  // (`dry`: checked as it would be applied, up to its first write, and nothing written)
  const p = projectPaths(root);
  // an idea's id from before it was joined to another (T1031), in a page or an app that hasn't heard: that one
  if (/^(idea|brainstorm)-/.test(a?.kind) && a.kind !== "idea-join" && typeof a.id === "string") a = { ...a, id: topOf(joinsOf(p), a.id) };
  const id = shuts(a, how.designer) ? String(a.id ?? "") : "";
  const press = (dry = false) => { const run = () => applyOne(root, a, { ...how, dry }); try { return QUEUE_KINDS.has(a?.kind) && !startsWork(p, a) ? withQueueLock(p.data, run) : run(); } catch (e) { if (e instanceof QueueBusy) return e.message; throw e; } };
  if (id && !whileDropping(p, a)) return shutting(p, id, press);
  const page = !whileDropping(p, a) ? workersPage(p, a) : null;
  // (another client's would be taken and go nowhere: its worker starts only by the designer's own press)
  if (page && !how.designer) return "A discovery worker made this page: press Refine on the board, and it makes the next round";
  return page ? nextRound(root, p, page, press) : press();
}

/** The presses a page may send again (T908): { presses: [{ id, of, at, error }] }, the newest PRESSES_KEPT, in the state
 *  folder so that the version that takes over knows them. `of` is a digest of the action. Written before the press is
 *  applied, and with its outcome after: `error`, "" when done, else the refusal's first MOST_REFUSAL characters (it can
 *  quote the press). One with no outcome was cut off in the middle. `unsure`: when a file that couldn't be read was
 *  replaced by this one; for UNSURE_MS after, longer than a page tries again, a press not in it may be one of the lost. */
export const pressesFile = (name) => stateFor(name) + "/presses.json";
const PRESSES_KEPT = 200, MOST_REFUSAL = 500, UNSURE_MS = 60_000, PRESS_ID = /^[\w-]{8,64}$/;
const CUT_OFF = "The board stopped while it was taking this, so it may have gone through: check the board before you send it again";
const NOT_SURE = "The board couldn't read which presses it has taken, so it did nothing with this one: check the board, and send it again in a minute if it isn't there";
/** pageWords' `said` for an action that threw: some of it may be done. */
export const WENT_WRONG = "the board couldn't finish it";
const ANOTHER = "This was sent with another press's ID, so nothing was done: send it again";
/** The presses file; no presses when there is none yet. Throws for one that can't be read or isn't a list of presses. */
function readPresses(name) {
  let text;
  try { text = fs.readFileSync(pressesFile(name), "utf8"); } catch (e) { if (e.code === "ENOENT") return { presses: [] }; throw e; }
  const v = JSON.parse(text);
  if (!Array.isArray(v?.presses)) throw new Error("not a list of presses");
  return { presses: v.presses.filter(x => typeof x?.id === "string"), unsure: v.unsure };
}

/** How the press `a` with this ID came out when it was applied: its refusal, "" when done; null for one never seen (or no
 *  ID). An ID seen with another action is refused. So is a press when the kept ones can't be read, and for UNSURE_MS
 *  after, since it may be one of them: that file is copied aside and a new one started. A project whose name stateFor
 *  refuses keeps none, and every press on it is refused (T932). */
export function pressedBefore(root, id, a) {
  if (!PRESS_ID.test(id ?? "")) return null;
  const { name } = projectPaths(root), bad = badNameSaid(root, name);
  if (bad) return `${bad}. Nothing was done`;
  let kept;
  try { kept = readPresses(name); }
  catch (e) {
    const why = `board: the kept presses can't be read (${e.code ?? "not the board's JSON"})`;
    // when either fails the old file stays, and each press is refused until it can be read or replaced
    try {
      copyState(stateFor(name), "presses.json", "presses.json.unreadable");
      writeState(stateFor(name), "presses.json", { presses: [], unsure: new Date().toISOString() });
      console.error(`${why}: copied to presses.json.unreadable, and presses are refused for a minute`);
    } catch (no) { console.error(`${why}, nor set aside, so every press is refused: ${no.message}`); }
    return NOT_SURE;
  }
  const seen = kept.presses.find(x => x.id === id);
  if (!seen) return kept.unsure && Math.abs(Date.now() - Date.parse(kept.unsure)) < UNSURE_MS ? NOT_SURE : null;
  if (seen.of !== itemStamp(a)) return ANOTHER;
  return typeof seen.error === "string" ? seen.error : CUT_OFF;
}

/** `apply`, once for each press ID (T908): one seen before isn't applied, and comes out as it did then. With no ID, or
 *  one that isn't an ID, it only applies it. What `apply` throws comes back as a refusal. A press whose ID can't be kept
 *  isn't applied: sent again, it would be twice. */
export function applyOnce(root, a, how, id) {
  const go = () => { try { return apply(root, a, how); } catch (e) { return `bad action: ${pageWords(e, WENT_WRONG)}`; } };
  if (!PRESS_ID.test(id ?? "")) return go();
  const before = pressedBefore(root, id, a);
  if (before !== null) return before;
  const { name } = projectPaths(root), of = itemStamp(a);
  const keep = (more) => writeState(stateFor(name), "presses.json", { presses: [...readPresses(name).presses.filter(x => x.id !== id), { id, of, at: new Date().toISOString(), ...more }].slice(-PRESSES_KEPT) });
  try { keep({}); } catch (e) {
    console.error(`board: a press wasn't kept, so it wasn't applied: ${e.message}`);
    return `The board couldn't save in its state folder (${e.code ?? "refused: its log says why"}), so nothing was done`;
  }
  const error = go();
  // not kept: sent again, it is told to check the board (CUT_OFF)
  try { keep({ error: String(error || "").slice(0, MOST_REFUSAL) }); } catch (e) { console.error(`board: how a press came out wasn't kept: ${e.code ?? "error"}`); }
  return error;
}

/** Whether action `a` is a Drop from before the confirm (T1028), whatever it was pressed on. */
function oldDrop(p, a) {
  if (a?.kind === "idea-park") return a.how === "no";
  if (a?.kind === "idea-verdict") return a.verdict === "drop";
  if (a?.kind === "idea-option") return actionOf(String(a.option ?? "")).kind === "drop";
  return a?.kind === "study-drop";
}

/** Why action `a` can't be taken because the idea it is on is being dropped (T1028: a study of it is still stopping), or "". */
function whileDropping(p, a) {
  const now = a?.kind === "idea-drop" ? [] : dropsOf(p).filter(d => !d.failed);
  if (!now.length) return "";
  // an answer to its open look or decide, a study's own press, by the page's name, and a message on a card that goes with it
  const answered = [a?.id, ...(a?.kind === "answers" && Array.isArray(a.answers) ? a.answers.map(x => x?.id) : [])];
  const its = now.find(d => (a?.name && d.list.studies.some(s => s.name === a.name)) || d.list.items.some(i => answered.includes(i)) || (["card-chat", "card-note"].includes(a?.kind) && [...d.list.cards, ...d.list.aside].includes(a.id)));
  if (its) return `${its.id} is being dropped: nothing more goes on it`;
  const qs = list(p.questions), on = [a?.id, a?.followUp, a?.makeIdea, a?.makeTask, a?.makeStudy, a?.makeConcept, a?.idea].filter(x => typeof x === "string").map(x => { const q = byId(qs, x); return q ? rootId(q) : x; });
  const id = on.find(x => dropping(p, x));
  return id ? `${id} is being dropped: nothing more goes on it` : "";
}

/** The designer's Drop (T1028) of idea `a.id`, or of its one study `a.study`: `a.confirm` is the key of the list they were shown.
 *  Returns "" or why nothing was dropped. `a.keep`: Keep, after one that failed: its notice goes. */
function ideaDrop(p, a, designer) {
  if (a.keep === true) return designer ? keepAfter(p, String(a.id ?? "")) : DROP_ON_BOARD;
  const r = checkDrop(p, designer ? readState(p.project, { readOnly: true }).ideas : [], a, { designer });
  const no = r.error ?? startDrop(p, r.list);
  if (no) return no;
  // as far as it goes now; a study still stopping, or a file in use, is gone on with by the board (server.mjs recover)
  sweepDrops(p);
  const failed = dropsOf(p).find(d => d.id === r.list.id)?.failed;
  return failed ? `Nothing was dropped. ${failed.why}` : "";
}

/** Applies one action to the project at `root`. Returns "" when done, or why it couldn't be. `designer`: the action came
 *  from the board page in the designer's browser (T566: the server saw its live socket's key); only then does a task
 *  carry a model, and an answer's bell line say `designer: true` (T763: the security check's named reviewer needs it). `live`: that
 *  page is open now; an answer from one just closed is stamped, but acts on no feedback report (T885). */
function applyOne(root, a, { designer = false, live = designer, signed, unsigned, lines, dry = false } = {}) {
  const p = projectPaths(root), going = whileDropping(p, a);
  if (going) return going;
  if (a?.kind === "answer" || a?.kind === "answers") {
    // a held report's item (T819): its button is the action itself, never an answer left for the PM
    const q = a.kind === "answer" ? readJson(p.queue, {}) : null;
    if (a.kind === "answer" && isHeld(root, q, a.id)) {
      const no = refused(root, live);
      if (no) return no;
      const does = actionIn(a.text), id = reportOf(q, a.id);
      if (!id) return "This item isn't its report's any more: look again";
      return does ? onReport(root, p, { id, ...does }, live) : "Press one of the item's buttons; only In my words takes a note";
    }
    return press(root, p, a, designer, live, { signed, unsigned, lines });
  }
  if (endsVerdict(p, a, designer)) return VERDICT_ON_BOARD;
  // Drop is one press, with its confirm (T1028): the ways before it are an old app's or tab's, and delete nothing
  if (oldDrop(p, a)) return DROP_ASKS;
  const { ids } = numberAll(p); // every To do and Queued line has its id before one is named
  switch (a?.kind) {
    case "todo": {
      const text = String(a.text ?? "").trim();
      if (!text) return "an empty to-do";
      const long = tooLong("This to-do", text, MAX.todo);
      if (long) return long;
      const im = imagesFrom(root, a.images), from = fromRule(p, a, text);
      if (im.error || from.error) return im.error || from.error;
      writeJson(p.todo, [...list(p.todo), withImages({ at: new Date().toISOString(), text: from.text, ...from.passage }, im.images)]);
      numberAll(p);
      return "";
    }
    case "task": {
      // New task (T251): straight to the end of Queued (its New section, no brief yet), numbered as any card, rung as
      // an idea's Queue is; it never was in To do
      const text = String(a.text ?? "").trim();
      if (!text) return "an empty task";
      const long = tooLong("This task", text, MAX.todo);
      if (long) return long;
      // the designer's click: the one place a model, Fable above all, is taken, recorded as theirs on the card (T562);
      // without the page's key (T566) a model is refused, whoever posted it
      const pick = parsePick({ agent: a.agent, model: a.model, effort: a.effort }, { designer });
      if (pick.error) return pick.error;
      if (pick.model && !designer) return MODEL_ON_BOARD;
      const im = imagesFrom(root, a.images), from = fromRule(p, a, text);
      if (im.error || from.error) return im.error || from.error;
      const at = new Date().toISOString();
      if (signed || unsigned) addPress(p.data, { at, press: randomUUID(), kind: "task", ids: [], status: "received", ...(signed ? { signed } : { unsigned, lines }) });
      writeJson(p.next, [...list(p.next), withImages({ at, text: from.text, ...from.passage, ...toSort(p, from.passage, at), ...boardCategory(p, a, text), ...pick, ...(designer && pick.agent ? { agentBy: "designer" } : {}), ...(pick.model ? { modelBy: "designer" } : {}) }, im.images)]);
      const item = numberAll(p).next.findLast(x => x.at === at && x.text === from.text);
      queuedRing(p, item ?? { text: from.text, images: im.images }, pick);
      return "";
    }
    case "drop": case "start": case "queue": {
      const todo = list(p.todo), item = todo.find(x => x.id === a.id);
      if (!item) return `no to-do ${a.id}`;
      if (a.kind === "drop") { writeJson(p.todo, todo.filter(x => x !== item)); return ""; }
      // Start takes the to-do off the list, as the /queue panel does: the bell line carries it to the PM
      // only the designer starts one whose question they haven't answered, or that isn't sorted (T906): sent back to To do
      // while it was, it has no hold left to say so
      if (a.kind === "start" && !designer && (item.sortAsk || (item.passage && !item.sort))) return `${item.id} ${item.sortAsk ? `waits for the designer's answer to ${item.sortAsk}` : "isn't sorted yet (does it change the rule, or only its words?)"}: only they can start it, on the board`;
      if (a.kind === "start") { writeJson(p.todo, todo.filter(x => x !== item)); bell(p, { kind: "start", text: sortedText(item, askOpen(p, item) ? `Its question ${askOf(item)} is still open: the answer says whether there is anything to build.` : ""), id: item.id, ...ring(p, item) }); return ""; }
      return queueTodo(p, item, { category: a.category }); // never `decide`: only next queue checks one
    }
    case "edit": {
      // a To do line's text, by its id; it keeps its time, number and place
      const todo = list(p.todo), item = todo.find(x => x.id === a.id);
      if (!item) return `no to-do ${a.id}`;
      // on a line made from a rule (T873) only the designer's own part is edited: the rule's is put back from its passage
      const typed = item.passage ? typedOf(a.text) : String(a.text ?? "").trim();
      if (!typed) return "an empty to-do";
      const long = tooLong("This to-do", typed, MAX.todo);
      if (long) return long;
      const text = item.passage ? `${typed}\n\n${passageText(item.passage)}` : typed;
      // images left out keep the line's own; a list (empty too) replaces them
      const im = a.images === undefined ? { images: item.images ?? [] } : imagesFrom(root, a.images);
      if (im.error) return im.error;
      if (text === item.text && im.images.join("\n") === (item.images ?? []).join("\n")) return "";
      const edited = withImages({ ...item, text }, im.images);
      // other words, or other images while its question is open: what was asked isn't this card any more, so the answer
      // leaves it alone and it is sorted again when it is queued. A label already settled stands for the same words
      if (text !== item.text || askOf(item)) { delete edited.sort; delete edited.sortAsk; delete edited.sortBeside; }
      writeJson(p.todo, todo.map(x => (x === item ? edited : x)));
      bell(p, { kind: "edit", id: item.id, text, list: "todo", ...ring(p, edited) });
      return "";
    }
    case "unqueue": {
      const next = list(p.next), item = next.find(x => x.id === a.id);
      if (!item) return `no Queued line ${a.id}`;
      // back in To do it loses its category too (T223): a category on a Queued card tells the doorbell the PM has seen it,
      // so a card queued again must arrive without one, or its "queued" line wouldn't wake the PM. Its agent, model and
      // effort go too (T407, T408): To do doesn't show one, so a card queued again is default unless picked again on New task
      const { category, categoryBy, agent, agentBy, model, modelBy, effort, pickDecide, queueDecide, ...rest } = unhold(item);
      if (rest.sort === "sorting") delete rest.sort; // (queued again, it is sorted again)
      writeJson(p.todo, [...list(p.todo), rest]);
      writeJson(p.next, next.filter(x => x !== item));
      bell(p, { kind: "cancel", text: item.text, whose: "PM", id: item.id, project: path.resolve(p.project) });
      return "";
    }
    case "nudge": {
      // "Start it next" (D272): the Queued line goes to the top, its hold is cleared, the PM is woken. The top line can
      // be nudged too (it rings again); nothing running is touched.
      const next = list(p.next), item = next.find(x => x.id === a.id);
      if (!item) return `no Queued line ${a.id}`;
      // a card held for the designer goes by their own press only (T906); that press stands for the answer, so the
      // card isn't held for it again (T929); a question still open stays beside it (askOf)
      const no = designer ? "" : designerHold(p, item);
      if (no) return no;
      if (designer && item.sortAsk) {
        if (askOpen(p, item)) item.sortBeside = item.sortAsk;
        delete item.sortAsk;
      }
      writeJson(p.next, [unhold(item), ...next.filter(x => x !== item)]);
      bell(p, { kind: "nudge", id: item.id, text: item.text });
      return "";
    }
    case "category": {
      // a Queued card's category (next.json), or an In progress one's (taken.json, not finished or closed): what
      // `ringmaster next category` writes (T213). For the metrics only, so nothing rings.
      const cats = readCategories(p.data), name = categoryNamed(cats, a.category);
      if (!name) return `${String(a.category ?? "")} isn't a category (${cats.map(c => c.name).join(", ")})`;
      const next = list(p.next), item = next.find(x => x.id === a.id);
      // the designer's pick replaces the board's guess (T465): no longer the board's, so it reads as seen
      if (item) { writeJson(p.next, next.map(x => (x === item ? { ...dropGuess(x), category: name } : x))); return ""; }
      // by its id or its real code (T581): a card taken under a sentence is picked as its `was` code
      const taken = list(p.taken), card = taken.find(t => (t.id === a.id || cardCode(t) === a.id) && !t.closed && !t.finished);
      if (!card) return `no Queued or In progress card ${a.id}`;
      writeJson(p.taken, taken.map(t => (t === card ? { ...t, category: name } : t)));
      return "";
    }
    case "dismiss": {
      // "Not now" on a watchdog alarm: hidden while it stays the same (id and title); the watchdog forgets the dismissal
      // once the alarm clears, so its next spell shows again
      const run = [...(readJson(p.watch, {}).runs ?? []), ...contextRuns(stateFor(p.name))].find(r => r.id === a.id);
      if (!run) return `${a.id} isn't on the board`;
      if (run.dismiss === false) return `${a.id} can't be dismissed: ${run.note ?? "it stays until it clears"}`;
      const key = runKey(run);
      writeJson(p.dismissed, [...list(p.dismissed).filter(d => d.id !== a.id), key]);
      bell(p, { kind: "dismiss", id: a.id, text: run.title ?? key.title });
      return "";
    }
    case "release-prep": {
      // "Prep next release" while the map's Release count is amber (T61, T635): asks the PM to plan
      // and ready the next version, once; it stands until a version is ready or the count moves on (askedFor)
      const r = releasesFor(p), state = stateFor(p.name);
      const asked = askedFor(r, readAsked(state));
      const run = releaseWarning(r, asked);
      if (!run) return `fewer than ${SOFT + 1} lines wait for a release: nothing to prep`;
      if (!run.prep) {
        const ready = r.versions.find(v => v.status === "ready");
        // T511 r1: a ready version whose Mac run is going
        return ready?.mac?.state === "running" ? `${ready.version} is waiting on its Mac check: Release… is your go once that passes`
          : `${ready?.version} is ready: Release… in its details is your go`;
      }
      if (asked) return "";
      askPrep(state, r, run.prep);
      bell(p, { kind: "release-prep", version: run.prep.version, count: run.prep.count, text: run.title });
      return "";
    }
    case "release-go": {
      // Release, confirmed, on the release dialog (T87): the designer's go (D319, as Done on "Cut" was). The next version
      // is cut at what has landed (unlanded items move on), made ready, and marked `go`; a "Cut" item left from before
      // T636 is answered so it leaves Your work; the PM is rung to tag it and run `ringmaster release tagged`. Once per version.
      const git = gitFor(p.project), log = git.mainLog(), tags = git.tags(), plan = readPlan(planFile(p));
      const lines = placedLines(completedFor(p, git, readJson(p.ids, {}).done ?? {}).lines, git, log);
      // the go is for what the dialog showed: a merge landing between opening it and confirming changes the cut
      // (a go without them, from a page older than this check, is refused: nothing says what the designer saw)
      if (!Array.isArray(a.lines)) return "this Release didn't say which lines it showed: reload the board, then Release";
      {
        const now = releaseState(lines, tags, plan, p.project, log).cut;
        const same = (x, y) => x.length === y.length && [...x].sort().join("\n") === [...y].sort().join("\n");
        if (now && now.version === a.version && !same(now.lines.map(l => l.text), a.lines.map(String)))
          return `${a.version} changed since you opened it (${now.lines.length} lines now, ${a.lines.length} shown): look again, then Release`;
      }
      let g;
      try { g = goPlan(lines, tags, plan, String(a.version ?? ""), p.project, undefined, log); } catch (e) { return pageWords(e, "the board couldn't plan this release"); }
      if (g.again) return "";
      // T511 r1: no tag until a Mac run passed at the commit being tagged. None yet starts one (or joins the one going),
      // and the PM is told to wait: the check-in rings the tag command when it passes. A run that can't start refuses
      // the go, with nothing written
      const v = g.plan.find(x => x.version === g.version);
      let m;
      try { m = macCheck({ p, v, lines, log, state: stateFor(p.name), join: true }); } catch (e) { return pageWords(e, "the board couldn't check this release's Mac run"); }
      const command = m.mac ? "" : cutRun(v, lines, p.project, log, undefined, m.sha ?? undefined).commands[0];
      writeJson(planFile(p), g.plan);
      withAnswerLock(p.queue, () => {
        const id = `R-cut-${g.planned}`, q = readJson(p.queue, {});
        if ((q.run ?? []).some(r => r.id === id || r.id === `R-cut-${g.version}`)) {
          const answers = readJson(p.answers, {});
          for (const r of q.run) if (r.id === id || r.id === `R-cut-${g.version}`) answers[r.id] = "Release";
          writeJson(p.answers, answers);
        }
      });
      bell(p, { kind: "release-go", version: g.version, count: g.count, text: `Release ${g.version}`, command,
        ...(m.mac ? { mac: m.mac.url || `${MAC_FILE} on ${m.mac.repo}, branch ${m.mac.branch}` } : {}),
        ...(g.moved.length ? { moved: g.moved, to: g.to } : {}), ...(g.planned !== g.version ? { planned: g.planned } : {}) });
      return "";
    }
    case "release-hold": {
      // Keep adding on the release dialog (T307, D-T307): the next version (`version`, its number in the plan) held open:
      // back to planned, new work joins it, plan never readies it; its "Cut" item leaves Your work (and any answer left
      // for it) until the designer releases it from Releases. No bell: nothing for the PM to do
      const git = gitFor(p.project), lines = completedFor(p, git, readJson(p.ids, {}).done ?? {}).lines;
      let h;
      try { h = holdPlan(lines, git.tags(), readPlan(planFile(p)), String(a.version ?? "")); } catch (e) { return pageWords(e, "the board couldn't hold this release open"); }
      if (h.again) return "";
      writeJson(planFile(p), h.plan);
      withAnswerLock(p.queue, () => {
        const id = `R-cut-${h.was}`, q = readJson(p.queue, null);
        if (q?.run?.some(r => r.id === id)) { q.run = q.run.filter(r => r.id !== id); writeJson(p.queue, q); }
        const answers = readJson(p.answers, null);
        if (answers && typeof answers === "object" && id in answers) { delete answers[id]; writeJson(p.answers, answers); }
      });
      return "";
    }
    case "deploy-go": {
      // Deploy, confirmed, on a released version (T170, D-T170deploy): the board never runs the command; it marks the
      // version deploying and rings the PM with `ringmaster release deploy <v>` (T216), which the PM runs: the config's
      // deploy in a worktree at the tag, stamped deployed or deploy-failed. Only the newest tag deploys from the board (an older one is a stale page)
      const plan = readPlan(planFile(p)), d = deployOf(p.config.deploy, gitFor(p.project).tags(), plan);
      if (!d) return "this project has no deploy command (\"deploy\" in .ringmaster/config.json)";
      const version = vname(String(a.version ?? ""));
      if (!version || !hasTag(p.project, version)) return `there's no tag ${version ?? a.version}: only a released (tagged) version deploys`;
      if (d.next?.version !== version) return `the newest release is ${d.next?.version}: only it deploys from the board`;
      // the PM is only rung with the command the confirm showed (as release-go checks its lines): the config may have changed
      if (typeof a.command !== "string") return "this Deploy didn't say which command it showed: reload the board, then Deploy";
      if (a.command !== d.next.command) return `the deploy command changed since you opened it (it's now: ${d.next.command}): look again, then Deploy`;
      if (d.versions[version]?.deploying) return `${version} is already deploying: the PM marks it deployed or failed`;
      writeJson(planFile(p), markDeploy(plan, version, "deploying"));
      bell(p, { kind: "deploy-go", version, text: `Deploy ${version}`, command: d.next.command });
      return "";
    }
    case "pool": {
      // the worker count (MP1, D-T46-settings): `pool` in the data folder's settings.json, board-written state like the
      // other volatile files (D211), never the tracked config; no bell (the PM's next `ringmaster team pick` reads it)
      const n = a.size;
      if (!Number.isInteger(n) || n < POOL_MIN || n > POOL_MAX) return `the worker count is a whole number from ${POOL_MIN} to ${POOL_MAX}`;
      const file = path.join(p.data, "settings.json");
      const prev = readJson(file, {});
      writeJson(file, { ...(prev && typeof prev === "object" && !Array.isArray(prev) ? prev : {}), pool: n });
      return "";
    }
    case "worker-harness": {
      if (!designer) return "Only the designer can change the default worker on the board.";
      const before = workerHarnessOf(p.data);
      const saved = saveWorkerHarness(p.data, a.harness);
      if (saved.error) return saved.error;
      if (before !== saved.workerHarness) {
        const choice = { pm: "match the PM", codex: "Codex", agy: "Gemini", claude: "Claude" }[saved.workerHarness];
        bell(p, { kind: "worker-harness", text: `The designer set new workers to ${choice}: start new cards with no agent override; workers already running keep theirs.` });
      }
      return "";
    }
    // a feedback report's actions (T819, feedback.mjs): the designer's alone; no bell but a new idea's
    case "feedback": return onReport(root, p, a, designer);
    // approvals given without a touch, confirmed with one (T803): the signature becomes the newest press on each. The server
    // checked it against the list as it is now; without one there is nothing to confirm with
    case "confirm": {
      if (!signed) return "Confirming needs a touch of your key. Nothing was confirmed: look at the list again";
      const items = JSON.parse(signed.payload).items, press = randomUUID();
      addPress(p.data, { at: new Date().toISOString(), press, kind: "confirm", ids: items.flatMap(i => i.id ?? []), status: "received", signed });
      bell(p, { kind: "confirm", text: namesOf(items), press });
      return "";
    }
    // a Your work card was face up a second, or opened (T252): no bell, the PM isn't told
    case "viewed": return markViewed(p, a.ids);
    case "desktop-notify": {
      // the laptop's Notifications switch (T108): `desktopNotify` in the data folder's settings.json, beside `pool`;
      // the board server reads it before each desktop notification (desktop.mjs desktopOn). No bell
      if (typeof a.on !== "boolean") return "on is true or false";
      const file = path.join(p.data, "settings.json");
      const prev = readJson(file, {});
      writeJson(file, { ...(prev && typeof prev === "object" && !Array.isArray(prev) ? prev : {}), desktopNotify: a.on });
      return "";
    }
    case "question": {
      if (a.featurePick !== undefined && (a.brainstorm !== true ||
          ["about", "followUp", "makeIdea", "makeTask", "makeStudy", "makeConcept"].some(k => a[k] !== undefined)))
        return "Only a new Feature can choose a model";
      // a question (T49): kept in questions.json, answered by the asker (T339) or, with `asker: false`, rung to the PM as an
      // /ask turn, the doorbell saving the answer.
      // With `about` (T99, Assess): a feasibility read on that To do idea, its text built here, its images the idea's
      if (a.about !== undefined) {
        const q = assess(p, ids, root, String(a.about));
        if (typeof q === "string") return q;
        const line = { kind: "question", id: q.id, text: q.text, about: q.about, ...ring(p, q) };
        toAnswer(p, line, { id: q.id, thread: q.id, text: asks(q), images: line.images ?? [] });
        return "";
      }
      // Make an idea (T105, D-T105): the PM writes the idea from the thread's last answer; its reply becomes the idea
      // (questions.mjs settleIdeas), never an answer
      // Make a task (T251), the same way: its reply is queued, linked to the question
      // Make a study (T406), the same way again: its reply is queued as research, saying it is a study
      if (a.makeIdea !== undefined || a.makeTask !== undefined || a.makeStudy !== undefined) {
        const make = a.makeIdea !== undefined ? "idea" : a.makeTask !== undefined ? "task" : "study";
        if (make === "study" && askerOn(p)) return designer ? pressStudy(p, a) : "Only the designer has a study made, on the board";
        // (T646) an answer's option picked to make it: the card is written from its words
        const { error, ...pick } = makePick(a, make, designer);
        if (error) return error;
        // before the make, as for an answer: one that can't be recorded throws, with nothing made
        if (signed || unsigned) addPress(p.data, { at: new Date().toISOString(), press: randomUUID(), kind: "task", ids: [], status: "received", ...(signed ? { signed } : { unsigned, lines }) });
        // a Make goes on with the idea (T1027): one Parked, or Active over a Park, is Active, and the card goes to Queued
        const from = String(a.makeIdea ?? a.makeTask ?? a.makeStudy), asked = byId(list(p.questions), from), was = asked && ideaState(p, rootId(asked));
        let r;
        const no = goesOn(p, takes(p, was) ? was : undefined, `asked for ${make === "idea" ? "an idea" : `a ${make}`} from`, () => (r = addMake(p, ids, from, make, undefined, typeof a.option === "string" ? a.option : "", pick)).error ?? "");
        if (no) return no;
        const on = make === "idea" ? { makeIdea: r.q.makeIdea } : make === "task" ? { makeTask: r.q.makeTask } : { makeStudy: r.q.makeStudy };
        const line = { kind: "question", id: r.q.id, text: r.ring, ...on, ...ring(p, { images: r.root.images }) };
        toAnswer(p, line, { id: r.q.id, thread: r.root.id, text: r.short, ...seededJob(p, r.root, r.plain, r.ring, r.q.id), brainstorm: !!r.root.brainstorm });
        return "";
      }
      // Summarize to doc (T508): the Brainstorm's session writes a concept from the thread; its reply is a draft the
      // designer edits and saves (concept-save), never a card or an answer
      if (a.makeConcept !== undefined) {
        const r = addSummary(p, ids, String(a.makeConcept));
        if (r.error) return r.error;
        const line = { kind: "question", id: r.q.id, text: r.ring, makeConcept: r.q.makeConcept, ...ring(p, { images: r.root.images }) };
        toAnswer(p, line, { id: r.q.id, thread: r.root.id, text: r.short, ...seededJob(p, r.root, r.plain, r.ring, r.q.id), brainstorm: true });
        return "";
      }
      const text = String(a.text ?? "").trim();
      const responds = a.followUp !== undefined;
      // its images (T80), checked as an idea's are; the bell names them as absolute paths for the PM to read. A response's
      // too (T669: a long paste kept as a file), which may then have no words
      const im = imagesFrom(root, a.images, responds ? "A response" : "A question");
      if (!text && !(responds && im.images?.length)) return "an empty question";
      const long = tooLong("This question", text, MAX_QUESTION);
      if (long) return long;
      if (im.error) return im.error;
      // Respond (T105): a follow-up in an answered question's thread; the PM is asked it with the thread before it,
      // or alone when the live PM is the session that answered and hasn't been compacted since (T281)
      if (responds) {
        // a dropped idea takes none, though its thread was never closed (T858): its chat has no box, but the Ask dialog, a
        // For you card or an old page can still ask
        // (any turn of the thread may name it; one that left the board, Done over a day, is still dropped)
        const on = byId(list(p.questions), String(a.followUp)), idea = on && rootId(on);
        const was = idea ? ideaState(p, idea) : undefined, at = new Date();
        if (marksOf(p)[idea]?.dropped && !["active", "parked"].includes(was?.state)) return `${idea} is dropped: it takes no messages`;
        const r = wakes(p, was, () => {
          const r = addFollowUp(p, ids, String(a.followUp), text, at.toISOString(), { session: pmSession(p)?.sessionId, state: stateFor(p.name) }, im.images, (q) => ideaTalks(p, q.id), designer === true);
          if (!r.error) wake(p, was, new Date(at.getTime() - 1).toISOString());
          return r;
        });
        if (r.error) return r.error;
        // the thread's first images ride every turn, as before; the response's own after them
        const line = { kind: "question", id: r.q.id, text: r.ring, followUp: r.q.followUp, ...ring(p, { images: [...new Set([...(r.root.images ?? []), ...im.images])] }) };
        // a picked-up idea (T535): with no session kept, its fresh one starts from its concept and conclusion, not the thread
        toAnswer(p, line, { id: r.q.id, thread: r.root.id, text: r.short, ...seededJob(p, r.root, r.says, r.whole, r.q.id, { message: true }), images: line.images ?? [], brainstorm: !!r.root.brainstorm });
        return "";
      }
      const pick = a.featurePick === undefined ? undefined : newFeature(p, a.featurePick, designer);
      if (pick?.error) return pick.error;
      const selected = pick ? { featurePick: pick } : {};
      const from = fromRule(p, a, text);
      if (from.error) return from.error;
      // `designer` (T1042): it came with the page's or the app's key, so it may start a discovery worker. Never taken from the
      // message; and not with a rule's own words in it, nor a note's or a study's title (below): those aren't the designer's
      const q = addQuestion(p, ids, from.text, undefined, im.images, "", { ...from.passage, ...(designer === true && !from.passage.passage ? { designer } : {}), ...(a.brainstorm === true ? { brainstorm: true, ...selected } : {}) });
      const line = { kind: "question", id: q.id, text: q.text, ...(q.brainstorm ? { brainstorm: true } : {}), ...ring(p, q) };
      toAnswer(p, line, { id: q.id, thread: q.id, text: asks(q), images: line.images ?? [], brainstorm: !!q.brainstorm, ...selected });
      return "";
    }
    // a message in a card's chat (T451): kept on the card's thread, answered by its host (the asker on a card job), the
    // reply streamed to the page; no bell, and nothing reaches the member
    case "card-chat": {
      const id = String(a.id ?? "");
      if (!CARD_ID.test(id) || !onBoard(p, id)) return `${id || "That"} isn't a card on the board`;
      const text = String(a.text ?? "").trim();
      if (!text) return "an empty message";
      const long = tooLong("This message", text, MAX_MESSAGE);
      if (long) return long;
      if (!askerOn(p)) return "The card chat needs the asker, and this project has it off (asker: false)";
      // one message at a time (round 2): refused while the host is still on the last one
      const sent = send(p, id, { at: new Date().toISOString(), from: "you", text });
      if (sent.error) return sent.error;
      starter(p, cardJob(id, text, sent.before));
      return "";
    }
    // the card chat's line to the builder (T452, core/card-note.mjs): Send note delivers by the builder's state (sent to a
    // working one, held for an idle or exited one, kept on the card with none, to the PM while its review runs), the PM
    // copied with a card-note bell line; Wake sends the held notes; Stop relays the designer's words with reply --stop
    case "card-note": {
      const text = String(a.text ?? "").trim();
      const long = tooLong("This note", text, MAX_MESSAGE);
      if (long) return long;
      return sendNote(p, String(a.id ?? ""), text, { ...(typeof a.scope === "boolean" ? { scope: a.scope } : {}), ring: (line) => bell(p, line), reply: replyFor(p) });
    }
    case "card-wake": return wakeNotes(p, String(a.id ?? ""), { reply: replyFor(p) });
    case "card-stop": return stopMember(p, String(a.id ?? ""), typeof a.words === "string" ? a.words : "", { reply: replyFor(p) });
    case "question-done": return questionDone(p, String(a.id ?? ""));
    // an answer opened (T406 step 3): no longer new, and still in For you (T1048); no bell
    case "question-read": {
      const id = String(a.id ?? "");
      return /^Q\d+$/.test(id) ? withQueueLock(p.data, () => questionRead(p, id)) : cardRead(p, id); // a card's chat too (T1031)
    }
    // an answered question (T69): archived, back from the archive, or dismissed (out of For you, its thread kept: T1048); no bell
    case "question-archive": return questionArchive(p, String(a.id ?? ""));
    case "question-unarchive": return questionUnarchive(p, String(a.id ?? ""));
    case "question-dismiss": {
      // one with no answer goes whole, and what a discovery worker makes there (T1042) is stopped first: its page would
      // come to a chat that is gone
      const id = String(a.id ?? ""), at = new Date().toISOString(), run = !dismissKeeps(p, id) && runsOf(p).find(r => chatOf(r) === id && isLive(r));
      if (run && !designer) return `“${run.title}” is being made there: stop it first, on the board`;
      // (all in one hold of the queue's lock: when that can't be had, nothing is stopped either, T1031)
      return withQueueLock(p.data, () => (run && (questionDismiss(p, id, at, true) || stopFor(p, id, "Its question was dismissed."))) || questionDismiss(p, id, at));
    }
    // a brainstorm's conclusion (T406 step 2): the designer's own response marked as the pick, or Close with conclusion
    // (a decided.md line, B-<id>; the brainstorm leaves the open list). No bell
    case "brainstorm-pick": return brainstormPick(p, String(a.id ?? ""), String(a.from ?? ""));
    // decided while parked (a page from before the park): the park is lifted, as the option's Decided does (T858), or the
    // idea would stay Parked over its conclusion and a message would reopen it
    case "brainstorm-close": {
      const id = String(a.id ?? "");
      if (!designer) return DONE_ON_BOARD;
      const it = ideaState(p, id);
      return it?.dropped && it.state === "done" ? `${id} is dropped already` : brainstormClose(p, id, String(a.text ?? ""), undefined, dry) || ideaDone(p, id, dry);
    }
    // Start a job → Fable review on an open brainstorm (T507): a background asker job on Fable with a spending cap, its
    // result a line in the thread; refused while one runs, without the asker, or past the Brainstorm's job limit. No bell
    case "brainstorm-review": {
      if (!askerOn(p)) return "A Fable review needs the asker, and this project answers questions through the PM";
      const r = startReview(p, String(a.id ?? ""));
      if (r.error) return r.error;
      starter(p, r.job);
      return "";
    }
    // Save on a Brainstorm's concept draft (T508): checked and kept in concepts.json, then rung to the PM, who writes it
    // into the project's knowledge/ (ringmaster concept save). Save is the designer's go to merge that one file
    case "concept-save": {
      const r = saveConceptDraft(p, String(a.id ?? ""), String(a.slug ?? "").trim(), String(a.text ?? ""));
      if (r.error) return r.error;
      bell(p, { kind: "concept", id: String(a.id), question: r.root.id, project: p.name, slug: r.save.slug, where: r.where.mode, text: r.save.text });
      return "";
    }
    // Raise a Brainstorm's job limit (T507), from Start's refusal: $10 more, a decided.md line. No bell
    case "brainstorm-raise": return raiseJobLimit(p, String(a.id ?? ""));
    // a study into or out of this board's archive (T400): kept in the data folder, the page left where it is
    case "study-archive": case "study-unarchive": return archiveStudy(p.data, String(a.name ?? ""), a.kind === "study-archive");
    // a study's outcome (T406): Needs work sends it back for another round, Go ahead decides it
    case "study-needs-work": case "study-go": return studyOutcome(root, p, a);
    // Park an idea (T535): Later → Parked, with a one-line reason if one is sent. Its queued cards
    // leave Queued and stay on the idea (kept whole in the mark, offered back at Pick up); cards in progress finish.
    // `summarize`: a Brainstorm's Summarize to doc turn first (T508), on the session it still has. Rings the PM
    case "idea-park": return parkIdea(p, ids, a, false, dry);
    // The verdict on an idea's prototype, and taking it back (T867)
    case "idea-verdict": return !designer ? VERDICT_ON_BOARD : withAnswerLock(p.queue, () => withQueueLock(p.data, () => ideaVerdict(root, p, a, dry)));
    // Done (T1027), and the Reviewed that an app or tab from before it sends, whatever build it was pressed on
    case "idea-done": case "idea-reviewed": return !designer ? DONE_ON_BOARD : withAnswerLock(p.queue, () => withQueueLock(p.data, () => ideaDone(p, String(a.id ?? ""), dry)));
    // Drop (T1028): deletes for good what its confirm listed. Never in QUEUE_KINDS: it stops a study first, and takes its own locks
    case "idea-drop": return ideaDrop(p, a, designer);
    case "guide-queue": return !designer ? GUIDE_ON_BOARD : withAnswerLock(p.queue, () => withQueueLock(p.data, () => guideQueue(p, a)));
    case "guide-discard": return !designer ? GUIDE_ON_BOARD : guideDiscard(p, a);
    case "idea-change": {
      if (!designer) return VERDICT_ON_BOARD;
      // a Refine taken back (T1042): the round its worker is making is stopped, and the page stays as it was
      const id = String(a.id ?? ""), v = marksOf(p)[id]?.verdict, change = (only) => withAnswerLock(p.queue, () => withQueueLock(p.data, () => ideaChange(p, id, a.reviewed, only)));
      const refused = v?.how === "refine" ? change(true) : "", no = refused || v?.how !== "refine" ? "" : stopFor(p, id, "You took the Refine back.", { name: v.study });
      return refused || (no ? `${no}. Nothing was changed` : change(false));
    }
    // Stop on what a discovery worker is making (T1042)
    case "discovery-stop": {
      if (!designer) return "Only the designer stops it here, on the board";
      if (!runsOf(p).some(r => r.id === a.id)) return `nothing called ${a.id} is being made`;
      return stopWork(p, String(a.id), "You stopped it.");
    }
    // An answer's option that parks or drops its idea (T858, "Park: <reason>"): what the button does, with the option's
    // words as the reason, once: used, it is marked on the thread and refused after. "Decided: <conclusion>", on an answer
    // from before T1027, does what Done does
    case "idea-option": {
      const id = String(a.id ?? ""), o = settleOption(p, id, String(a.on ?? ""), String(a.option ?? ""));
      if (o.error) return o.error;
      const at = new Date().toISOString();
      if (o.kind === "decided") {
        const no = designer ? ideaDone(p, id, dry) : DONE_ON_BOARD;
        if (no || dry) return no;
        conclude(p, id, { text: o.words, at, from: o.on });
      } else {
        const no = parkIdea(p, ids, { id, how: "later", reason: o.words }, true, dry);
        if (no || dry) return no;
      }
      markSettled(p, id, o, at);
      return "";
    }
    // Keep a line of an idea's chat, or take one off (T864): on the idea's mark, whatever its state; no bell, no job
    case "idea-keep": case "idea-unkeep": {
      const id = String(a.id ?? ""), mark = marksOf(p)[id], root = ideaRoot(p, id);
      if (!root) return `no idea ${id} on this board`;
      const r = a.kind === "idea-keep" ? keepLine(mark, [root, ...(root.thread ?? [])], { on: String(a.on ?? ""), text: a.text, note: a.note, by: a.by }) : unkeepLine(mark, String(a.line ?? ""));
      if (r.error) return r.error;
      saveMark(p, id, r.mark);
      return "";
    }
    // The designer's own title for a chat (T1031), which no later answer's name takes the place of
    case "idea-rename": {
      const id = String(a.id ?? "");
      if (!designer) return RENAME_ON_BOARD;
      const i = ideaState(p, id);
      if (!i || i.from === "todo") return `no chat ${id} on this board`;
      if (i.dropped && i.state === "done") return `${id} is dropped: it is only to read`;
      const r = giveTitle(marksOf(p)[id], a.title);
      if (r.error) return r.error;
      saveMark(p, id, r.mark);
      return "";
    }
    // Join to another idea, and taking it back (T1031): two chats are one, under `into`. Rings the PM, who keeps their cards
    case "idea-join": {
      if (!designer) return JOIN_ON_BOARD;
      const r = joinPress(p, String(a.id ?? ""), String(a.into ?? ""), "designer");
      if (r.error) return r.error;
      const { from, into, kind, name } = r.join;
      bell(p, { kind: "idea", id: into, how: "join", from, text: `The designer joined ${kind === "decide" ? "the decide" : "the idea"} ${from}${name ? ` (${name})` : ""} to the idea ${into}: they are one, ${into}, and ${from} leads there.${r.aside.length ? ` Put aside with it and still out of Queued: ${r.aside.join(", ")}.` : ""}` });
      return "";
    }
    case "idea-unjoin": {
      if (!designer) return JOIN_ON_BOARD;
      const r = unjoinPress(p, String(a.id ?? ""));
      if (r.error) return r.error;
      bell(p, { kind: "idea", id: r.join.into, how: "unjoin", from: r.join.from, text: `The designer took the join of ${r.join.from} and ${r.join.into} back: they are two again.` });
      return "";
    }
    // The model that answers an idea's chat from its next reply on (T900); a reply being written keeps its own
    case "idea-model": {
      const id = String(a.id ?? ""), root = ideaRoot(p, id);
      if (!designer) return IDEA_MODEL_ON_BOARD;
      if (!CHAT_MODELS.includes(a.model)) return "an idea's model is opus, sonnet or fable";
      if (!root) return `no idea ${id} on this board`;
      if (root.featurePick && root.featurePick.agent !== "claude") return `${id} is answered by Codex: its model stays the one it was started with`;
      if (!askerOn(p)) return "the PM answers this project's ideas: there is no model to pick";
      if (!ideaTalks(p, id)) return `${id} takes no messages`;
      setChatModel(p, id, a.model);
      return "";
    }
    // A side thread on one line of an idea's chat (T869): opened, said in, brought back in one line, removed
    case "idea-side": case "idea-side-say": case "idea-side-back": case "idea-side-remove": return sideAction(p, ids, a);
    // Pick up an idea (T535): a parked, done or dropped one is Active again, the same id and chat; its model session is
    // forgotten, so its next turn starts a fresh one from its concept and conclusion (`seed`), never the old transcript.
    // Its cards are offered back, not queued: `cards` names the offered ones to put back in Queued (on a picked-up idea
    // too). A To do idea starts a Brainstorm from its words: the note leaves To do and the idea is the new Q. Rings the PM
    case "idea-pickup": {
      const id = String(a.id ?? ""), marks = marksFor(p, ideaState(p, id)), was = marks[id] ?? {};
      const want = Array.isArray(a.cards) ? a.cards.map(String) : [];
      // a note a Brainstorm made is that idea's card, not an idea to pick up (T549)
      const note = /^T\d+$/.test(id) && noteIsIdea(p, id, marks) ? list(p.todo).find(t => t.id === id) : null;
      if (note) {
        if (want.length) return `${id} has no cards to queue`;
        // its first message, sent from the note's own reply box (T858): the chat starts from the note and that message
        const said = String(a.text ?? "").trim(), im = imagesFrom(p.project, a.images, "A message");
        if (im.error) return im.error;
        if (was.dropped && (said || im.images.length)) return `${id} is dropped: it takes no messages`; // (Pick up alone restores it)
        const long = tooLong("This message", said, MAX_QUESTION);
        if (long) return long;
        // together they are one question, held to a question's limits before anything is written; the note alone always
        // picks up, so a long one can be picked up first and answered after
        const text = said ? `${note.text}\n\n${said}` : note.text, images = [...new Set([...(note.images ?? []), ...im.images])];
        if (said && text.length > MAX_QUESTION) return `${tooLong(`${id} and this message together`, text, MAX_QUESTION).replace(" is ", " are ")}. Pick it up first, then send the message`;
        if (im.images.length && images.length > IMAGE.most) return `${id} and this message hold ${images.length} images together; the most is ${IMAGE.most}. Pick it up first, then send the message`;
        const q = addQuestion(p, ids, text, undefined, images, "", { ...(note.passage ? { passage: note.passage } : {}), brainstorm: true });
        writeJson(p.todo, list(p.todo).filter(t => t.id !== id));
        const { [id]: _gone, ...others } = marks;
        writeJson(ideasFile(p), { ...others, [q.id]: { pickedUp: q.at, from: id } });
        const line = { kind: "question", id: q.id, text: q.text, brainstorm: true, ...ring(p, q) };
        toAnswer(p, line, { id: q.id, thread: q.id, text: asks(q), images: line.images ?? [], brainstorm: true });
        bell(p, { kind: "idea", id: q.id, how: "pickup", text: `The designer picked up the To do idea ${id} (${note.text.split("\n")[0]}): it is the Brainstorm ${q.id} now, and ${id} is off To do.` });
        return "";
      }
      const root = ideaRoot(p, id);
      const it = ideaState(p, id);
      if (id.startsWith("study:") && (String(a.text ?? "").trim() || a.images?.length)) return studyChat(p, ids, it, id, a, marks);
      if (!it || (!root && it.from !== "study")) return `no idea ${id} on this board`;
      const offered = was.cards ?? [], back = offered.filter(c => want.includes(c.id));
      const missing = want.filter(c => !offered.some(x => x.id === c));
      if (missing.length) return `${missing.join(", ")} ${missing.length === 1 ? "isn't a card" : "aren't cards"} ${id} offers back`;
      const fresh = it.state !== "active" || !!(was.parked || was.dropped); // put away, by its mark or by what it is (T1027)
      if (!fresh && !back.length) return `${id} is Active already`;
      const at = new Date().toISOString(), left = offered.filter(c => !back.includes(c));
      const { verdict } = was, { cards: _c, ...rest } = fresh ? lifted(was, !!it.build) : was;
      if (fresh && root) dropSession(p, id);
      // and the study a Drop put away with it is open again, unless its own card has changed it since
      if (fresh && verdict?.how === "drop" && !verdict.alone && studyStamp(p, verdict.study) === verdict.left) restoreStudy(p.data, verdict.study, verdict.outcome, verdict.archived);
      writeJson(ideasFile(p), { ...marks, [id]: { ...rest, ...(fresh ? { pickedUp: at, ...(root ? { seed: { at, text: seedOf(p, root, was, summaryOf(p, id)) } } : {}) } : {}), ...(left.length ? { cards: left } : {}) } });
      if (back.length) writeJson(p.next, [...list(p.next), ...back.map(c => ({ ...c, at }))]);
      const title = root ? String(root.text).split("\n")[0] : it.title;
      bell(p,
        ...(fresh ? [{ kind: "idea", id, how: "pickup", text: `The designer picked the idea ${id} (${title}) up again.${back.length ? ` Back in Queued: ${back.map(c => c.id).join(", ")}.` : ""}${left.length ? ` Offered back, not queued: ${left.map(c => c.id).join(", ")}.` : ""}`, ...(back.length ? { cards: back.map(c => c.id) } : {}) }] : []),
        ...back.map(c => ({ kind: "next", text: c.text, id: c.id, ...ring(p, c) })));
      return "";
    }
    case "question-idea": {
      // Make an idea (T69, D356): a new idea from what the designer typed, linked back to the question (and so its
      // answer); the question is archived with a link to the idea, and the idea carries the question's images (T80).
      // No bell, as an added idea has none
      const id = String(a.id ?? ""), text = String(a.text ?? "").trim();
      const no = ideaRefusal(p, id);
      if (no) return no;
      if (!text) return "an empty idea";
      const long = tooLong("This idea", text, MAX.todo);
      if (long) return long;
      const at = new Date().toISOString();
      // its images, checked again: only our own attachments still on disk are carried (one gone since is left out,
      // never a refusal the designer couldn't fix)
      const qi = byId(list(p.questions), id)?.images;
      const images = (Array.isArray(qi) ? [...new Set(qi)] : []).filter(i => imageFile(root, i)).slice(0, IMAGE.most);
      writeJson(p.todo, [...list(p.todo), withImages({ at, text, question: id }, images)]);
      const idea = numberAll(p).todo.findLast(x => x.question === id && x.at === at)?.id;
      return questionArchive(p, id, idea, at);
    }
    case "restart": {
      // Restart PM (T50): the doorbell in the PM's session carries it out (core/pm-restart.mjs); refused here when it can't
      const why = restartRefusal(p);
      if (why) return why;
      askRestart(stateFor(p.name));
      return "";
    }
    case "pm-restart-force": {
      // Restart anyway (T172): the board ends the stuck PM's Claude and opens a fresh `ringmaster pm` window; its steps go
      // to pm-restart.json as it runs (core/pm-restart.mjs, forceRestart), so the action answers at once. No bell: the
      // fresh PM's doorbell rings what waits in the board files
      const r = forceRefusal(p);
      if (r.why) return r.why;
      // it ends its record itself; should even that throw, the board still shows why
      void forceRestart(r.go).catch(e => { try { forceStopped(r.go.state, e); } catch { /* nothing more to write to */ } });
      return "";
    }
    case "pm-start": {
      // Start the PM (T954): a `ringmaster pm` window as Restart anyway opens it, with nothing to end first. Its first
      // step is on disk before this returns, so a second press is refused. No bell: there's no PM to ring
      if (!designer) return START_ON_BOARD;
      const r = startRefusal(p);
      if (r.why) return r.why;
      void startPm(r.go).catch(e => { try { forceStopped(r.go.state, e); } catch { /* nothing more to write to */ } });
      return "";
    }
    case "pm-harness": {
      // Switch the PM's harness/model/effort (`pm` in <data>/settings.json); when `restart` is true and a PM runs,
      // ends the running PM and opens a fresh `ringmaster pm` window on the new harness.
      const saved = savePmConfig(p.data, { harness: a.harness, model: a.model, effort: a.effort });
      if (saved.error) return saved.error;
      if (a.restart === true) {
        const installed = detectHarnesses();
        if (!installed[saved.harness]) return `${saved.harness} isn't installed on this machine, so the board won't restart the PM onto it`;
        const s = pmSession(p), v = pmVitals(p);
        if (v?.restart && restartRunning(v.restart)) return "A restart is already running";
        if (s && v && v.state !== "down") {
          const terminal = readJson(MACHINE_FILE, {}).terminal;
          if (!terminal) return "Saved the PM harness, but the machine config has no terminal to reopen it: restart with ringmaster pm in its window";
          const procInfo = pmProcess(s.pid, p.project, p.pmName, stateFor(p.name));
          if (typeof procInfo === "string") return procInfo;
          const go = {
            state: stateFor(p.name),
            project: p.project,
            name: p.name,
            pid: s.pid,
            start: String(s.procStart ?? ""),
            path: augmentedPath(),
            terminal,
            ringmaster: `${HARNESS}/current/bin/ringmaster`,
            fresh: () => { const n = pmSession(p); return !!n && n.pid !== s.pid; },
          };
          void forceRestart(go).catch(e => { try { forceStopped(go.state, e); } catch {} });
        }
      }
      return "";
    }
    default: return `unknown action ${a?.kind}`;
  }
}
