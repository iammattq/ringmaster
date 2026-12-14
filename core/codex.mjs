#!/usr/bin/env node
// `ringmaster codex`: Codex for a card, through the harness, on a budget (T195, D-codexbudget). A member on a card runs
//
//   ringmaster codex <card> [--effort low|medium|high|xhigh] -- <codex exec args>
//
// which runs `codex exec -c model_reasoning_effort=<effort> <args>` in the caller's folder, its output streamed. The card
// must have a brief in the tasks folder and be one of the caller's branch codes (cardRefusal). Under a lock (withLock),
// the checks below pass and a started line {run, card, member, at, effort, state} goes in <data>/codex/runs.jsonl, so
// runs started at once each count; on exit a {run, finished, exit, limitHit, resetsAt} line finishes it. The checks:
//   - the budget: the card's brief's `Codex:` line (`Codex: 3 runs, medium`; a bare `Codex: 5 runs` keeps medium), else
//     DEFAULT (3 runs at medium). A run past the budget is refused, and so is an effort above the brief's;
//   - the pick gate: after a card's first run, the next is refused until the PM runs `ringmaster codex go <card>` (after
//     the designer has picked from what the first run explored). One go opens the rest of the budget;
//   - the limit: a run that fails (non-zero exit) with Codex's usage-limit message on stderr ("You've hit your usage limit … try again at
//     6:15 PM.") is logged with that reset time (local), the member is told to stop and report, and every card's run is
//     refused until the time passes (the limit is the account's, not the card's). A run that hit the limit used no budget;
//   - a failed start (T615, D-codexfail): a run that exits non-zero having printed nothing on stdout and done no other work (e.g. the model in
//     ~/.codex/config.toml isn't offered on the account) is logged `failedAtStart: true`, used no budget either and
//     leaves the gate as it was; the member is told the reason (stderr's last lines). Non-zero after output still counts,
//     and so does one that made its picture or changed the folder's commits or files (T624, workMark).
// The tool guard (core/tool-guard.mjs) refuses a bare `codex exec` / `codex e` in any session, naming this command.
//
//   ringmaster codex go <card>        the PM's: open the card's gate (refused outside the PM's session)
//   ringmaster codex status [card]    runs used, the budget, the gate and the last limit hit
//
// The board's card reads "Codex 1 of 3", or "Codex limit: resets 6:15 pm" while the limit holds: the watchdog puts
// summary() in watch.json (`codex`), the card's face shows it (board/src/ly1/faces.tsx).
// CODEX_BIN names the codex program (tests use a stand-in). Nothing here retries or waits out a limit.
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA, LEDGER, TASKS, needProject } from "./paths.mjs";
import { isMain, localIso, readJson, writeJson } from "./queue-lib.mjs";
import { branchCodes } from "./board/origins.mjs";
import { imageSize } from "./looks.mjs";
import { readLedger } from "./ledger.mjs";
import { acceptedLooks, answerToCarry, briefPath, carries, imageBrief, repeatedAnswers } from "./image-card.mjs";

export const EFFORTS = ["low", "medium", "high", "xhigh"];
export const DEFAULT = { runs: 3, effort: "medium" };
const CARD = /^[A-Z]+\d[A-Za-z0-9]*$/;
const dirOf = (data = DATA) => path.join(data, "codex");
const runsFile = (data) => path.join(dirOf(data), "runs.jsonl");
const goFile = (data) => path.join(dirOf(data), "go.json");
const promptsDir = (data) => path.join(dirOf(data), "prompts");

/** The card's budget: its brief's `Codex:` line, else DEFAULT. { runs, effort, from: "brief" | "default" }. */
export function budgetOf(card, tasks = TASKS) {
  let files = [];
  try { files = fs.readdirSync(tasks).filter(f => f.startsWith(card + "-") && f.endsWith(".md")); } catch {}
  for (const f of files) {
    const m = /^Codex:\s*(\d+)\s*runs?\b(?:\s*,?\s*(low|medium|high|xhigh)\b)?/im.exec(fs.readFileSync(path.join(tasks, f), "utf8"));
    if (m) return { runs: Number(m[1]), effort: m[2]?.toLowerCase() ?? DEFAULT.effort, from: "brief" };
  }
  return { ...DEFAULT, from: "default" };
}

/** Every logged run, oldest first. */
export function readRuns(data = DATA) {
  let lines = [];
  try { lines = fs.readFileSync(runsFile(data), "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
  // a run is logged as it starts ({run, card, …, state: "started"}), so runs started at once each count, and finished
  // by a later line ({run, finished, exit, limitHit, resetsAt}); one never finished (killed) still counts as used
  const out = [], byId = new Map();
  for (const l of lines) {
    if (l.finished && byId.has(l.run)) { const r = byId.get(l.run); delete r.state; Object.assign(r, { exit: l.exit, limitHit: l.limitHit, resetsAt: l.resetsAt }, l.failedAtStart ? { failedAtStart: true } : {}, l.outcome ? { outcome: l.outcome } : {}); continue; }
    if (l.finished) continue;
    const r = { ...l };
    if (r.run) byId.set(r.run, r);
    out.push(r);
  }
  return out;
}

/** Runs `fn` holding the runs log's lock (a folder made exclusively; one older than a minute is a dead run's, taken
 *  over), so a check and its started line can't interleave with another run's. */
export function withLock(fn, data = DATA) {
  const lock = path.join(dirOf(data), "lock");
  fs.mkdirSync(dirOf(data), { recursive: true });
  const until = Date.now() + 10_000;
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== "EEXIST") throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 60_000) { fs.rmdirSync(lock); continue; } } catch {}
      if (Date.now() > until) throw new Error(`the runs log is locked (${lock}); try again`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try { return fn(); } finally { try { fs.rmdirSync(lock); } catch {} }
}

/** Why the caller may not run Codex on this card at all: the card has no brief in the tasks folder, or isn't one of the
 *  codes its branch starts with (feature/t195-… → T195). A sentence, or null. */
export function cardRefusal(card, { tasks = TASKS, branch = currentBranch() } = {}) {
  let brief = false;
  try { brief = fs.readdirSync(tasks).some(f => f.startsWith(card + "-") && f.endsWith(".md")); } catch {}
  if (!brief) return `${card} has no brief in the tasks folder: Codex runs only on a briefed card, your own.`;
  const codes = branchCodes(branch);
  if (!codes.includes(card)) return `${card} isn't your card: your branch ${branch || "(none)"} is for ${codes.join(", ") || "no card"}. Codex runs on your own card's budget.`;
  return null;
}
function currentBranch() {
  try { return execFileSync("git", ["branch", "--show-current"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; }
}
/** The cards whose gate the PM opened: { card: at }. */
export const readGates = (data = DATA) => readJson(goFile(data), {});

/** The newest limit hit whose reset time hasn't passed: its run, or null. A hit with no reset time holds nothing. */
export function limitHolds(runs, now = Date.now()) {
  const hit = [...runs].reverse().find(r => r.limitHit);
  return hit?.resetsAt && Date.parse(hit.resetsAt) > now ? hit : null;
}

/** Whether a run used budget: not one that hit the limit, nor one that failed at start (T615). */
export const spent = (r) => !r.limitHit && !r.failedAtStart;

/** A card's state: { used, budget, effort, from, gate: "none" | "closed" | "open", lastLimit }. Runs that hit the limit
 *  or failed at start don't count as used. */
export function cardState(card, { runs = readRuns(), gates = readGates(), tasks = TASKS } = {}) {
  const mine = runs.filter(r => r.card === card), used = mine.filter(spent).length, b = budgetOf(card, tasks);
  const gate = used === 0 ? "none" : gates[card] ? "open" : "closed";
  return { used, budget: b.runs, effort: b.effort, from: b.from, gate, lastLimit: [...mine].reverse().find(r => r.limitHit) ?? null };
}

/** The local time a reset reads as, for messages ("6:15 pm", or "Nov 26, 6:15 pm" on another day). */
export function resetWords(at, now = Date.now()) {
  const d = new Date(at), n = new Date(now);
  const h = d.getHours() % 12 || 12, time = `${h}:${String(d.getMinutes()).padStart(2, "0")} ${d.getHours() < 12 ? "am" : "pm"}`;
  if (d.toDateString() === n.toDateString()) return time;
  return `${d.toLocaleString("en-US", { month: "short" })} ${d.getDate()}, ${time}`;
}

/** Why this run may not start: a sentence naming what to do, or null. */
export function refusal(card, effort, { runs = readRuns(), gates = readGates(), tasks = TASKS, now = Date.now() } = {}) {
  const s = cardState(card, { runs, gates, tasks });
  const hold = limitHolds(runs, now);
  if (hold) return `Codex's usage limit holds until ${resetWords(hold.resetsAt, now)} (hit on ${hold.card}). Don't wait it out: report.sh question with what you have.`;
  if (EFFORTS.indexOf(effort) > EFFORTS.indexOf(s.effort)) return `${card}'s Codex budget is at ${s.effort} reasoning (${s.from === "brief" ? "its brief's Codex: line" : "the default"}); ${effort} is above it. Run at ${s.effort} or lower, or ask the PM to raise it in the brief.`;
  if (s.used >= s.budget) return `${card} has used its ${s.budget} Codex run${s.budget === 1 ? "" : "s"} (${s.from === "brief" ? "its brief's Codex: line" : "the default budget"}). Stop and report.sh question with what you have; only the PM raises the budget, with a Codex: line in the brief.`;
  if (s.gate === "closed") return `${card}'s first Codex run is done: stop for the designer's pick. Report what it explored (report.sh question); the PM runs ringmaster codex go ${card} once the designer has picked, and then you have ${s.budget - s.used} run${s.budget - s.used === 1 ? "" : "s"} left.`;
  return null;
}

/** Codex's usage-limit message in a failed run's stderr (never stdout: the model's answer could quote it): { limitHit, resetsAt } (resetsAt a local ISO time, or null when the
 *  message gives none). Codex says "You've hit your usage limit. … try again at 6:15 PM." on the same day, else
 *  "… try again at Nov 26th, 2026 6:15 PM.", in local time. */
export function limitOf(output, now = Date.now()) {
  const text = String(output ?? "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
  if (!/hit your usage limit|usage limit reached/i.test(text)) return { limitHit: false, resetsAt: null };
  const m = /try again at ([^\n]+?)\.?(?:\s*$|\.\s|\n)/im.exec(text);
  const at = m ? resetTime(m[1], now) : null;
  return { limitHit: true, resetsAt: at ? localIso(at) : null };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** A reset time as Codex prints it, as a Date: "6:15 PM" (today, or tomorrow if that has passed), or
 *  "Nov 26th, 2026 6:15 PM". null if it reads neither way. */
export function resetTime(words, now = Date.now()) {
  const w = String(words).trim(), hours = (h, ap) => (Number(h) % 12) + (/pm/i.test(ap) ? 12 : 0);
  let m = /^(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(w);
  if (m) {
    const d = new Date(now);
    d.setHours(hours(m[1], m[3]), Number(m[2]), 0, 0);
    if (d.getTime() < now - 60_000) d.setDate(d.getDate() + 1);
    return d;
  }
  m = /^([A-Za-z]{3})[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\s+(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(w);
  const month = m ? MONTHS.indexOf(m[1].toLowerCase()) : -1;
  if (m && month >= 0) return new Date(Number(m[3]), month, Number(m[2]), hours(m[4], m[6]), Number(m[5]));
  return null;
}

/** For the board (watch.json's `codex`): each card with runs, { used, budget }, and the limit while it holds. */
export function summary({ runs = readRuns(), gates = readGates(), tasks = TASKS, now = Date.now() } = {}) {
  const cards = {};
  for (const card of new Set(runs.map(r => r.card))) {
    const s = cardState(card, { runs, gates, tasks });
    if (s.used > 0 || s.lastLimit) cards[card] = { used: s.used, budget: s.budget };
  }
  const hold = limitHolds(runs, now);
  return { cards, ...(hold ? { limit: { resetsAt: hold.resetsAt, card: hold.card } } : {}) };
}

// ---- Image cards (T420, D-imgproc). A card whose brief has `Image reference: <path> — controls <roles>` lines
// (core/image-card.mjs) runs as
//   ringmaster codex <card> [--effort …] --out <new image> --prompt-file <txt> [--edit <image> | --fresh "<why>"] [-- <codex exec flags>]
// ringmaster codex attaches each reference (and the edit target) itself, labelled with its role in a header put before
// the prompt, so the reference can't leave the loop. Before the budget is taken it refuses: a brief line out of form, a
// reference or edit target missing or not a png/jpg/webp it can read, a dropped reference whose decision isn't in the
// ledger, a missing or empty prompt file, an --out that exists or whose folder doesn't, a run after the card's first
// with neither --edit nor --fresh "<why>", a prompt without the designer's newest answer word for word
// (image-card.mjs answerToCarry), and any codex exec arg after -- that isn't a flag it knows (or is -i/--image, or a
// prompt: the prompt is the file). Its stdin is closed (T116's hang: stdin on an open socket). The started line carries
// `image`: { inputs: [{ path, role, sha }], prompt (its copy under codex/prompts/), out, edit | fresh, answer (the ledger
// id carried) }; the finished line `outcome`: "image" (--out is a readable image written by the run) or "no image".

/** codex exec's flags (0.17x), as a member may pass them after --; -i/--image is ringmaster codex's own on an image card. */
export const EXEC_FLAGS = {
  value: new Set(["-c", "--config", "-m", "--model", "-s", "--sandbox", "-p", "--profile", "-C", "--cd", "--add-dir", "--output-schema", "--color", "-o", "--output-last-message", "--local-provider", "--enable", "--disable"]),
  bare: new Set(["--dangerously-bypass-approvals-and-sandbox", "--skip-git-repo-check", "--json", "--oss", "--ephemeral", "--ignore-user-config"]),
};
/** Why an image run's codex exec args (after --) are refused, or null. */
export function badExecArgs(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i], [name, eq] = a.startsWith("--") && a.includes("=") ? [a.slice(0, a.indexOf("=")), true] : [a, false];
    if (name === "-i" || name === "--image" || /^-i./.test(name)) return "the reference and edit target are attached by ringmaster codex itself, each labelled with its role: take -i/--image out (a reference goes in the brief's Image reference: line, the edit target in --edit)";
    if (!a.startsWith("-")) return `"${a.length > 40 ? a.slice(0, 40) + "…" : a}" after --: on an image card the prompt goes in --prompt-file, and only codex exec flags follow --`;
    if (EXEC_FLAGS.value.has(name)) {
      if (eq) continue;
      if (i + 1 >= args.length || args[i + 1].startsWith("-")) return `${name} needs a value`;
      i++;
      continue;
    }
    if (EXEC_FLAGS.bare.has(name) && !eq) continue;
    return `${a} isn't a codex exec flag ringmaster codex knows (${[...EXEC_FLAGS.value, ...EXEC_FLAGS.bare].join(", ")}): a bad flag spends a run (T116). Take it out, or ask the PM`;
  }
  return null;
}

const IMAGE_FILE = /\.(png|jpe?g|webp)$/i;
const sha = f => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex").slice(0, 16);
/** A file that is a png/jpg/webp this can read the size of, or the sentence why not. */
function readableImage(file, what) {
  if (!fs.existsSync(file)) return `${what} ${file} not found`;
  try { fs.accessSync(file, fs.constants.R_OK); } catch { return `${what} ${file} isn't readable`; }
  if (!imageSize(file)) return `${what} ${file} isn't a png, jpg or webp ringmaster can read`;
  return null;
}

/**
 * The image run's plan, or why it's refused, writing nothing: { error } or { inputs, prompt, out, edit?, fresh?, answer? }.
 * `opts` are the CLI's --out, --prompt-file, --edit, --fresh; `args` the codex exec args after --.
 */
export function imagePlan(card, brief, opts, args, { runs = readRuns(), ledger = LEDGER, cwd = process.cwd(), root } = {}) {
  const no = error => ({ error });
  if (brief.problems.length) return no(`${card}'s brief: ${brief.problems.join("; ")}`);
  const where = p => briefPath(p, { cwd, ...(root ? { root } : {}) });
  const decided = new Set(readLedger(ledger).flatMap(s => s.entries.map(e => e.id)));
  for (const d of brief.dropped) if (!decided.has(d.by)) return no(`${card}'s brief drops ${d.path} on ${d.by}, which isn't in the ledger: a reference leaves the loop only when the designer drops it (name their decision's id)`);
  const inputs = [];
  for (const r of brief.refs) {
    const file = where(r.path), bad = readableImage(file, "the reference");
    if (bad) return no(`${bad}. It goes with every run on ${card} (its brief's Image reference: line): fix the path, or the designer drops it (Image dropped: <path> — <decision id>)`);
    inputs.push({ path: file, role: `the designer's reference: it controls ${r.roles}` });
  }
  if (!opts.prompt) return no("an image run needs --prompt-file <txt>: the request, with the designer's words in it");
  const promptFile = path.resolve(cwd, opts.prompt);
  let prompt = "";
  try { prompt = fs.readFileSync(promptFile, "utf8"); } catch { return no(`the prompt file ${opts.prompt} can't be read`); }
  if (!prompt.trim()) return no(`the prompt file ${opts.prompt} is empty`);
  if (!opts.out) return no("an image run needs --out <new image path>: where the picture goes, so the record can tell whether one came back");
  const out = path.resolve(cwd, opts.out);
  if (!IMAGE_FILE.test(out)) return no(`--out ${opts.out} isn't a .png, .jpg or .webp`);
  if (!fs.existsSync(path.dirname(out))) return no(`--out's folder ${path.dirname(out)} doesn't exist`);
  if (fs.existsSync(out)) return no(`--out ${opts.out} exists already: name a new file, so each round's picture stays on record`);
  if (opts.edit !== undefined && opts.fresh !== undefined) return no("--edit and --fresh together: a run edits the closest picture, or (with a reason) starts fresh, not both");
  if (opts.fresh !== undefined && !String(opts.fresh).trim()) return no('--fresh needs its reason: --fresh "<why the composition can\'t take the edit, or the designer\'s new direction>"');
  const earlier = runs.filter(r => r.card === card && spent(r));
  let edit;
  if (opts.edit !== undefined) {
    edit = path.resolve(cwd, opts.edit);
    const bad = readableImage(edit, "the edit target");
    if (bad) return no(bad);
    inputs.push({ path: edit, role: "the edit target, the closest picture so far: edit this picture; change what the request asks and keep the rest" });
  } else if (earlier.length && opts.fresh === undefined) {
    const last = [...earlier].reverse().find(r => r.image?.out && r.outcome === "image");
    return no(`${card} has had ${earlier.length} run${earlier.length === 1 ? "" : "s"}: after the first, a run edits the closest picture (--edit <image>${last ? `; the last picture made is ${last.image.out}` : ""}), or says why it starts fresh (--fresh "<why>": the designer picked a new direction, or the composition can't take the edit)`);
  }
  const carried = earlier.map(r => r.image?.answer).filter(Boolean);
  const answer = answerToCarry(card, carried, ledger);
  if (answer && !carries(prompt, answer.words)) return no(`the prompt doesn't carry the designer's answer ${answer.id} word for word. Put their words in the request as they wrote them (typos kept), then a short note of how to apply them:\n  ${answer.words}`);
  const bad = badExecArgs(args);
  if (bad) return no(bad);
  return { inputs: inputs.map(i => ({ ...i, sha: sha(i.path) })), prompt, out, ...(edit ? { edit } : {}), ...(opts.fresh !== undefined ? { fresh: String(opts.fresh).trim() } : {}), ...(answer ? { answer: answer.id } : {}) };
}

/** The header put before an image run's prompt: each attached image, in order, with its role. */
export function imageHeader(plan) {
  const lines = plan.inputs.map((i, n) => `Image ${n + 1} (${path.basename(i.path)}): ${i.role}.`);
  return [lines.length ? "Attached images, in order:" : "No images attached (the designer dropped the reference).", ...lines, `Make exactly one image and save it as ${plan.out}.`, ""].join("\n");
}

/** The member running it: its worktree's folder name, as report.sh names it (REPORT_NAME overrides). */
function member() {
  if (process.env.REPORT_NAME) return process.env.REPORT_NAME;
  try { return path.basename(execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()); } catch { return path.basename(process.cwd()); }
}

/** Runs codex exec, its output streamed through; the last 64 KB of its stderr is kept for the limit check (Codex prints
 *  its errors there; stdout carries the model's answer, which may say anything). `printed`: whether anything came on
 *  stdout (T615: a run that fails having printed nothing, and done no other work (T624, workMark), failed at start). */
function runCodex(effort, args, { stdin = "inherit" } = {}) {
  return new Promise((resolve) => {
    const bin = process.env.CODEX_BIN || "codex";
    const child = spawn(bin, ["exec", "-c", `model_reasoning_effort=${effort}`, ...args], { stdio: [stdin, "pipe", "pipe"] });
    let stderr = "", printed = false;
    child.stdout.on("data", (chunk) => { if (chunk.length) printed = true; process.stdout.write(chunk); });
    child.stderr.on("data", (chunk) => { process.stderr.write(chunk); stderr = (stderr + chunk.toString()).slice(-65536); });
    child.on("error", (e) => { process.stderr.write(`ringmaster codex: couldn't start ${bin}: ${e.message}\n`); resolve({ exit: 127, stderr, printed }); });
    child.on("close", (code, signal) => resolve({ exit: code ?? (signal ? 128 : 1), stderr, printed }));
  });
}

const USAGE = "usage: ringmaster codex <card> [--effort low|medium|high|xhigh] -- <codex exec args> | go <card> | status [card]";
const IMAGE_USAGE = "usage on an image card: ringmaster codex <card> [--effort …] --out <new image> --prompt-file <txt> [--edit <image> | --fresh \"<why>\"] [-- <codex exec flags>]";

/**
 * An image card's numbers (T420, D-imgproc's efficiency rule), from the run record and the ledger: image calls (runs
 * that used budget), runs that made no image (and runs from before T420, or killed, whose outcome isn't known),
 * accepted assets (its looks answered Good), the rough count of answers repeating an earlier one, and where to resume:
 * the newest picture a run made, with its inputs.
 */
export function imageMetrics(card, { runs = readRuns(), ledger = LEDGER, data = DATA } = {}) {
  const mine = runs.filter(r => r.card === card && spent(r));
  const accepted = acceptedLooks(card, { data, file: ledger });
  const last = [...mine].reverse().find(r => r.image?.out && r.outcome === "image") ?? null;
  return {
    calls: mine.length,
    noImage: mine.filter(r => r.outcome === "no image").length,
    unknown: mine.filter(r => !r.outcome).length,
    accepted,
    repeats: repeatedAnswers(card, ledger),
    resume: last ? { run: last.run, out: last.image.out, inputs: last.image.inputs, prompt: last.image.prompt } : null,
  };
}
/** imageMetrics as `codex status` prints it. */
export function imageLines(m) {
  const per = m.accepted.length ? `${Math.round((m.calls / m.accepted.length) * 10) / 10} image calls per accepted asset` : "no asset accepted yet";
  return [
    `image calls: ${m.calls}; accepted assets: ${m.accepted.length}${m.accepted.length ? ` (${m.accepted.join(", ")})` : ""}; ${per}`,
    `runs with no image: ${m.noImage}${m.unknown ? ` (and ${m.unknown} whose outcome isn't recorded: before T420, killed or still running)` : ""}`,
    `rough: ${m.repeats.length} designer answer${m.repeats.length === 1 ? "" : "s"} repeating an earlier one's words${m.repeats.length ? ` (${m.repeats.join(", ")})` : ""}, a stand-in for rounds re-correcting settled feedback; it can't tell a repeat from reused words`,
    m.resume ? `resume from: ${m.resume.out} (run ${m.resume.run}; prompt ${m.resume.prompt}; inputs ${m.resume.inputs.map(i => path.basename(i.path)).join(", ")})` : "resume from: no picture on record yet",
  ];
}

function status(card) {
  const runs = readRuns(), gates = readGates(), hold = limitHolds(runs);
  const cards = card ? [card] : [...new Set(runs.map(r => r.card))];
  if (!cards.length) console.log("No Codex runs yet.");
  for (const c of cards) {
    const s = cardState(c, { runs, gates });
    const gate = s.gate === "none" ? "first run not yet made" : s.gate === "open" ? `open (codex go ${String(gates[c]).slice(0, 16)})` : `closed: waits for ringmaster codex go ${c}`;
    const limit = s.lastLimit ? `; last limit hit ${String(s.lastLimit.at).slice(0, 16)}${s.lastLimit.resetsAt ? `, resets ${resetWords(s.lastLimit.resetsAt)}` : ""}` : "";
    console.log(`${c}: ${s.used} of ${s.budget} runs at ${s.effort} (${s.from === "brief" ? "brief" : "default"}); gate ${gate}${limit}`);
    if (imageBrief(c)) for (const l of imageLines(imageMetrics(c, { runs }))) console.log(`  ${l}`);
  }
  if (hold) console.log(`Codex's limit holds until ${resetWords(hold.resetsAt)} (hit on ${hold.card}).`);
}

async function main(argv) {
  needProject();
  const [first, ...rest] = argv;
  if (!first || first === "-h" || first === "--help") { console.log(USAGE); return first ? 0 : 2; }
  if (first === "status") { status(rest[0]); return 0; }
  if (first === "go") {
    const card = rest[0];
    if (!card || !CARD.test(card)) { console.error("usage: ringmaster codex go <card>"); return 2; }
    if (process.env.RINGMASTER_PM !== "1") { console.error(`ringmaster codex: only the PM opens a card's gate, after the designer's pick. Report what the first run explored (report.sh question) and wait.`); return 2; }
    writeJson(goFile(), { ...readGates(), [card]: localIso() });
    const s = cardState(card);
    console.log(`${card}: gate open; ${s.budget - s.used} of ${s.budget} Codex runs left. Tell the member.`);
    return 0;
  }
  const card = first;
  if (!CARD.test(card)) { console.error(`ringmaster codex: "${card}" isn't a card's code (T195).\n${USAGE}`); return 2; }
  // an image card (T420): its own flags before --, and the prompt comes from --prompt-file; any other card is as before
  const brief = imageBrief(card);
  const IMAGE_OPTS = { "--out": "out", "--prompt-file": "prompt", "--edit": "edit", "--fresh": "fresh" };
  let effort = null, args = rest;
  const opts = {};
  while (args.length && args[0] !== "--") {
    if (args[0] === "--effort" && EFFORTS.includes(args[1])) { effort = args[1]; args = args.slice(2); continue; }
    if (brief && IMAGE_OPTS[args[0]] && args[1] !== undefined) { opts[IMAGE_OPTS[args[0]]] = args[1]; args = args.slice(2); continue; }
    console.error(`ringmaster codex: unexpected ${args[0]} before --.\n${brief ? IMAGE_USAGE : USAGE}`);
    return 2;
  }
  args = args.slice(1);
  if (!args.length && !brief) { console.error(`ringmaster codex: nothing for codex exec after --.\n${USAGE}`); return 2; }
  if (args.some(a => /model_reasoning_effort/.test(a))) { console.error("ringmaster codex: the reasoning effort is set with --effort, within the card's budget; take model_reasoning_effort out of the codex args."); return 2; }
  const notYours = cardRefusal(card);
  if (notYours) { console.error(`ringmaster codex: refused. ${notYours}`); return 3; }
  // Plain runs pass through other flags and any literal prompt after exec's own --.
  const removed = args.indexOf("--full-auto");
  if (!brief && removed >= 0 && !args.slice(0, removed).includes("--")) {
    console.error(`ringmaster codex: refused (card ${card}, no run used). ${badExecArgs(["--full-auto"])}`);
    return 3;
  }
  effort ??= budgetOf(card).effort;
  // an image run's checks, all before the budget is taken: a refused run uses none
  const plan = brief ? imagePlan(card, brief, opts, args) : null;
  if (plan?.error) { console.error(`ringmaster codex: refused (image card ${card}, no run used). ${plan.error}`); return 3; }
  // the check and the started line under one lock: runs started at once can't all pass it
  const run = `${Date.now().toString(36)}-${process.pid}`;
  let image;
  if (plan) {
    fs.mkdirSync(promptsDir(DATA), { recursive: true });
    const copy = path.join(promptsDir(DATA), `${run}.txt`);
    fs.writeFileSync(copy, imageHeader(plan) + "\n" + plan.prompt);
    image = { inputs: plan.inputs, prompt: path.relative(DATA, copy), out: plan.out, ...(plan.edit ? { edit: plan.edit } : {}), ...(plan.fresh ? { fresh: plan.fresh } : {}), ...(plan.answer ? { answer: plan.answer } : {}) };
  }
  const started = withLock(() => {
    const no = refusal(card, effort);
    if (no) return no;
    fs.appendFileSync(runsFile(), JSON.stringify({ run, card, member: member(), at: localIso(), effort, state: "started", ...(image ? { image } : {}) }) + "\n");
    return null;
  });
  if (started) {
    if (image) fs.rmSync(path.join(DATA, image.prompt), { force: true });
    console.error(`ringmaster codex: refused. ${started}`);
    return 3;
  }

  const s = cardState(card);
  console.error(`ringmaster codex: ${card} run ${s.used} of ${s.budget}, at ${effort} reasoning.`);
  const t0 = Date.now();
  const execArgs = plan ? [...args, ...plan.inputs.flatMap(i => ["--image", i.path]), "--", fs.readFileSync(path.join(DATA, image.prompt), "utf8")] : args;
  const before = workMark();
  const { exit, stderr, printed } = await runCodex(effort, execArgs, plan ? { stdin: "ignore" } : {});
  // a limit hit is Codex failing with its message on stderr; a run that exits 0 did its work, whatever it printed
  const { limitHit, resetsAt } = exit !== 0 ? limitOf(stderr) : { limitHit: false, resetsAt: null };
  const outcome = plan ? imageOutcome(plan.out, t0) : null;
  // a failed start: Codex exited non-zero having printed nothing on stdout, so it did no work (T615). Stdout alone isn't
  // proof (T624): a run that made its picture, or changed the folder's files or commits, did work, and counts
  const failedAtStart = exit !== 0 && !printed && outcome !== "image" && workMark() === before;
  fs.appendFileSync(runsFile(), JSON.stringify({ run, finished: localIso(), exit, limitHit, resetsAt, ...(failedAtStart ? { failedAtStart } : {}), ...(outcome ? { outcome } : {}) }) + "\n");
  if (limitHit) {
    console.error(`Codex limit hit: resets ${resetsAt ? resetWords(resetsAt) : "at a time Codex didn't give"}. Stop and report.sh question with what you have.`);
    return exit || 3;
  }
  if (failedAtStart) {
    const why = startError(stderr), now = cardState(card);
    console.error(`ringmaster codex: Codex failed at start (exit ${exit}, nothing on stdout)${why ? `: ${why}` : ""}. This run wasn't counted: ${card} has used ${now.used} of ${now.budget} Codex runs. Fix the cause (e.g. the model in ~/.codex/config.toml) and run again, or report.sh question.`);
    return exit;
  }
  if (outcome) console.error(outcome === "image" ? `ringmaster codex: the picture is ${plan.out} (on record: the next run edits it with --edit).` : `ringmaster codex: no image at ${plan.out}: this run made no picture (on record as "no image").`);
  const after = cardState(card);
  const next = after.used >= after.budget ? "That was the last run of its budget." : after.gate === "closed" ? `Stop for the designer's pick: report what it explored (report.sh question); the PM runs ringmaster codex go ${card} after the pick.` : `${after.budget - after.used} run${after.budget - after.used === 1 ? "" : "s"} left.`;
  console.error(`ringmaster codex: ${card} has used ${after.used} of ${after.budget} Codex runs. ${next}`);
  return exit;
}

/** The caller's folder's work, as one string: its git head, its changed and untracked files, and its diff (T624), so a
 *  run that changed any of them shows a different mark. "" outside a git repository (no work can be seen there). */
export function workMark(cwd = process.cwd()) {
  const git = (...a) => execFileSync("git", ["-C", cwd, ...a], { encoding: "buffer", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 30 });
  const part = (...a) => { try { return crypto.createHash("sha1").update(git(...a)).digest("hex"); } catch { return "-"; } };
  try { git("rev-parse", "--git-dir"); } catch { return ""; }
  return [part("rev-parse", "-q", "--verify", "HEAD"), part("status", "--porcelain", "-uall"), part("diff", "HEAD", "--binary")].join(" ");
}

/** Why Codex failed at start, from its stderr: the last one or two non-empty lines, colours stripped, or "". */
export function startError(stderr) {
  const lines = String(stderr ?? "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split("\n").map(l => l.trim()).filter(Boolean);
  return lines.slice(-2).join(" / ").slice(0, 400);
}

/** Whether an image run made its picture: --out a readable image written since the run began. */
export function imageOutcome(out, since) {
  try { return fs.statSync(out).mtimeMs >= since - 1000 && imageSize(out) ? "image" : "no image"; } catch { return "no image"; }
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).then(code => process.exit(code), (e) => { console.error(e); process.exit(1); });
