#!/usr/bin/env node
// PM harness configuration and availability detection ("bring your own PM").
//
// Resolution order (most specific wins):
//   1. <data>/settings.json  `pm: { harness, model?, effort? }`  (per-project, written by the board UI)
//   2. ~/.config/ringmaster/config.json  `pm: { harness, model?, effort? }`  (machine default)
//   3. { harness: "claude" }
//
// CLI:
//   node core/pm-config.mjs get [--data <dir>]       print JSON { harness, model?, effort? }
//   node core/pm-config.mjs harnesses                print JSON { claude: bool, agy: bool }
//   node core/pm-config.mjs worker-harness [--data <dir>] [--pm <harness>] [--card <agent>] [--picked] [--budget] [--tsv]
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { claudeDir, codexHome, machine } from "./board/usage-collect.mjs";
import os from "node:os";
import path from "node:path";
import { read as readMachine } from "./machine.mjs";
import { DATA, LEDGER, MACHINE_FILE, PROJECT, STATE } from "./paths.mjs";
import { workerOf } from "./board/options.mjs";
import { cardCode, readLedger } from "./ledger.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { checkPress, taskFrom } from "./press-sign.mjs";
import { pressHome } from "./stack.mjs";

export const PM_HARNESSES = ["claude", "agy", "codex"];
export const WORKER_HARNESSES = ["pm", "claude", "agy", "codex"];
export const PM_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
export const PM_AGY_EFFORTS = ["low", "medium", "high", "xhigh"];
const CLAUDE_MODEL_RE = /^(opus|sonnet|haiku|fable|claude-)/i;
const MODEL_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/i;

/**
 * Validates and normalizes a PM harness config `{ harness, model?, effort? }`.
 * Returns `{ harness, model?, effort? }` or `{ error }`.
 */
export function parsePmConfig({ harness: rawHarness, model: rawModel, effort: rawEffort } = {}) {
  const h = rawHarness === undefined || rawHarness === "" ? "claude" : String(rawHarness).trim().toLowerCase();
  if (!PM_HARNESSES.includes(h)) return { error: `unknown PM harness ${JSON.stringify(rawHarness)} (expected ${PM_HARNESSES.join(", ")})` };
  let model;
  if (rawModel !== undefined && rawModel !== "") {
    if (typeof rawModel !== "string") return { error: `invalid model ${JSON.stringify(rawModel)}` };
    const m = rawModel.trim().toLowerCase();
    if (m && m !== "default") {
      if (!MODEL_RE.test(m)) return { error: `invalid model ${JSON.stringify(rawModel)}` };
      if (h === "codex" && CLAUDE_MODEL_RE.test(m)) return { error: `model "${m}" is a Claude model` };
      if (h === "agy" && CLAUDE_MODEL_RE.test(m)) return { error: `model "${m}" is a Claude model, not a Gemini/agy model` };
      if (h !== "agy" && /^gemini-/i.test(m)) return { error: `model "${m}" is a Gemini model (select harness "agy")` };
      model = m;
    }
  }
  let effort;
  if (rawEffort !== undefined && rawEffort !== "") {
    if (typeof rawEffort !== "string") return { error: `unknown effort ${JSON.stringify(rawEffort)}` };
    const e = rawEffort.trim().toLowerCase();
    if (e && e !== "default") {
      if (!PM_EFFORTS.includes(e)) return { error: `unknown effort ${JSON.stringify(rawEffort)} (expected ${PM_EFFORTS.join(", ")})` };
      if (h === "agy" && !PM_AGY_EFFORTS.includes(e)) return { error: `effort "${e}" isn't offered for Gemini (expected ${PM_AGY_EFFORTS.join(", ")})` };
      if (h === "codex" && e === "max") return { error: "unsupported Codex effort: max" };
      effort = e;
    }
  }
  return { harness: h, ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
}

/** Reads the effective PM config for a project (`<data>/settings.json` -> machine config -> claude default). */
export function pmConfigOf(dataDir = DATA, machine = readMachine()) {
  const settings = dataDir ? readJson(path.join(dataDir, "settings.json"), {}) : {};
  const raw = settings?.pm && typeof settings.pm === "object"
    ? settings.pm
    : machine?.pm && typeof machine.pm === "object"
      ? machine.pm
      : { harness: "claude" };
  const parsed = parsePmConfig(raw);
  return parsed.error ? { harness: "claude" } : parsed;
}

// Match AddMenu's live PM precedence. Codex uses an isolated home, so
// carry over only the PM CLI's two top-level model settings.
export function featureDefault(live, config, home = codexHome(machine())) {
  const agent = live?.harness || config.harness;
  const same = config.harness === agent ? config : {};
  let model = live?.model || same.model, effort = same.effort;
  if (agent === "claude" && (!model || !effort)) {
    // Claude reads its own settings on launch. Surface and pin known choices
    // without forwarding unrelated settings or guessing at custom aliases.
    const settings = readJson(path.join(claudeDir(machine()), "settings.json"), {});
    const cliModel = process.env.ANTHROPIC_MODEL || settings?.model;
    const cliEffort = process.env.CLAUDE_CODE_EFFORT_LEVEL || settings?.effortLevel;
    if (typeof cliModel === "string" && CLAUDE_MODEL_RE.test(cliModel) && MODEL_RE.test(cliModel)) model ||= cliModel;
    if (PM_EFFORTS.includes(cliEffort)) effort ||= cliEffort;
  }
  if (agent === "codex" && (!model || !effort)) {
    let content = "";
    try { content = fs.readFileSync(path.join(home, "config.toml"), "utf8"); }
    catch (e) { if (e.code !== "ENOENT") throw e; }
    for (const line of content.split("\n")) {
      if (/^\s*\[/.test(line)) break;
      const match = /^\s*(model|model_reasoning_effort)\s*=\s*["']([a-z0-9._-]+)["']\s*(?:#.*)?$/i.exec(line);
      if (match?.[1] === "model") model ||= match[2];
      if (match?.[1] === "model_reasoning_effort") effort ||= match[2];
    }
  }
  return { agent, ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
}

/** Saves the per-project PM config into `<data>/settings.json`, keeping other settings intact. */
export function savePmConfig(dataDir, config) {
  const parsed = parsePmConfig(config);
  if (parsed.error) return parsed;
  const file = path.join(dataDir, "settings.json");
  const prev = readJson(file, {});
  writeJson(file, { ...(prev && typeof prev === "object" && !Array.isArray(prev) ? prev : {}), pm: parsed });
  return parsed;
}

/** Validates and normalizes the default worker harness setting (`"pm"` / omitted = match PM, `"claude"`, `"agy"`, `"codex"`). */
export function parseWorkerHarness(raw) {
  if (raw === undefined || raw === null || raw === "") return { workerHarness: "pm" };
  if (typeof raw !== "string") return { error: `unknown worker harness ${JSON.stringify(raw)} (expected ${WORKER_HARNESSES.join(", ")})` };
  const h = raw.trim().toLowerCase();
  if (!h || h === "pm") return { workerHarness: "pm" };
  if (h === "claude" || h === "agy" || h === "codex") return { workerHarness: h };
  return { error: `unknown worker harness ${JSON.stringify(raw)} (expected ${WORKER_HARNESSES.join(", ")})` };
}

/** Reads the per-project default worker harness from `<data>/settings.json` (`"pm"` when omitted or invalid). */
export function workerHarnessOf(dataDir = DATA) {
  const settings = dataDir ? readJson(path.join(dataDir, "settings.json"), {}) : {};
  const parsed = parseWorkerHarness(settings?.workerHarness);
  return parsed.error ? "pm" : parsed.workerHarness;
}

/** Saves the per-project default worker harness into `<data>/settings.json`, keeping other settings intact. */
export function saveWorkerHarness(dataDir, harness) {
  const parsed = parseWorkerHarness(harness);
  if (parsed.error) return parsed;
  const file = path.join(dataDir, "settings.json");
  const prev = readJson(file, {});
  writeJson(file, { ...(prev && typeof prev === "object" && !Array.isArray(prev) ? prev : {}), workerHarness: parsed.workerHarness });
  return parsed;
}

/**
 * Resolves a fresh card first, then the default worker agent (`"claude"` | `"agy"` | `"codex"`) from project `settings.json` `workerHarness`
 * and the PM harness (`pmHarness` env override, else `pmConfigOf(dataDir, machine).harness`).
 * Codex PM still maps to `"claude"`: a Codex worker (T645) is the setting's or a card's pick, never matched from the PM.
 */
export function resolveWorkerHarness({ dataDir = DATA, pmHarness = "", machine = readMachine(), cardAgent = "", cardPick = false, codexBudget = false } = {}) {
  const workerHarness = workerHarnessOf(dataDir);
  // parsePick accepts only Claude models without an agent. Older picker drafts
  // and CLI cards can also specify just Claude effort.
  if (cardAgent || cardPick) {
    if (cardAgent && !["claude", "agy", "codex"].includes(cardAgent)) throw new Error("Unknown worker on the card. Set its agent to claude, agy or codex.");
    return { workerHarness, agent: cardAgent || "claude", source: "card" };
  }
  const pm = (String(pmHarness || "").trim().toLowerCase()) || pmConfigOf(dataDir, machine).harness;
  if (codexBudget && (workerHarness === "pm" ? pm : workerHarness) === "codex") {
    return { workerHarness, agent: "claude", source: "budget" };
  }
  if (workerHarness !== "pm") {
    return { workerHarness, agent: workerHarness, source: "setting" };
  }
  return { workerHarness: "pm", agent: pm === "agy" ? "agy" : "claude", source: "pm" };
}

const workerNames = { claude: "Claude", agy: "Gemini", codex: "Codex" };

/** Check the effective worker against the same default at add and at fresh launch.
 * A model without an agent is Claude's, as is max. Shared efforts follow the default. */
export function freshWorker({ name, override, designer, ...options }) {
  const cardAgent = options.cardAgent || (options.cardPick ? "claude" : "");
  if (!override && !cardAgent) return resolveWorkerHarness(options); // includes the automatic budget fallback
  const base = resolveWorkerHarness({ dataDir: options.dataDir, pmHarness: options.pmHarness });
  const pick = { agent: override || cardAgent, source: override ? "env" : "card" };
  if (!workerNames[pick.agent]) throw new Error("Unknown worker on the card. Set its agent to claude, agy or codex.");
  if (pick.agent !== base.agent && !(designer && cardAgent === pick.agent)) {
    const requested = workerNames[pick.agent];
    throw new Error(`The board default is ${workerNames[base.agent]}. ${requested} was requested for ${name}. Ask the designer "Can you add ${name} from New task on the board with ${requested} selected?"`);
  }
  return pick;
}

/**
 * The answered decide that lets a PM set a card's worker (T782, `ringmaster next pick … --decide`), the rules T763's
 * designerDecide (security-review.mjs) uses for a named reviewer, made structured (T782 back 3): `id`'s one line in the
 * ledger sections (ledger.mjs readLedger) is a decide (not a look's notes, a brainstorm's B- conclusion, backfilled or
 * superseded) whose id names one of `codes` (D-T780worker); the designer's newest answer to it on the board's bell
 * (`bells`, parsed lines) carries `designer: true` and `option` (both stamped by the board server, saveAnswers, for an
 * answer that is one of the decide's own options, pressed on the open page), is that option with no notes, and is the
 * ledger's answer; the press was for this `project` and for `card` as it is now (its digest, stamped with the press:
 * the card the page showed them, sent with the answer, so one edited between their look and their press, or since, isn't
 * the one they chose for; nor is a decide whose question or options changed under them, `decideChanged`), and the card hasn't come off the queue since (a `cancel` bell
 * line, the board's unqueue or a dropped idea, or `unqueued`, `next unqueue`'s list: queued again, it is asked again); and the option
 * ends in a `[worker: …]` tag (board/options.mjs workerOf) naming `agent`, and `model` when it names one. Free text picks
 * no worker. Returns { entry, option, worker, namesModel } or { error }.
 */
export function workerDecide({ sections = [], bells = [], unqueued = [], id, agent, model = "", codes = [], card, project = PROJECT } = {}) {
  const want = String(id ?? "").trim().toLowerCase();
  const entries = sections.flatMap(s => s.entries).filter(e => e.id.toLowerCase() === want);
  const entry = entries.at(-1);
  const requested = workerNames[agent] ?? agent;
  const ask = `Put an option ending in [worker: ${agent}] on a decide about the card for the designer to press, or have them add the card from New task with ${requested} selected.`;
  if (!entry) return { error: `${id} isn't answered in the ledger (decided.md): a worker pick needs the designer's answer. ${ask}` };
  // an id used twice (a decide cleared and asked again) can pair the new line with the old answer's stamp: no pick from it
  if (entries.length > 1) return { error: `${entry.id} is in the ledger more than once, so its board answer can't be tied to one of them. ${ask}` };
  if (entry.supersededBy) return { error: `${entry.id} is superseded by ${entry.supersededBy}: name the decide that holds now.` };
  if (entry.look || /^b-/i.test(entry.id) || /^answer unknown/.test(entry.answer)) return { error: `${entry.id} is ${entry.look ? "a look's notes" : /^b-/i.test(entry.id) ? "a brainstorm's conclusion" : "a backfilled line with no answer"}, not a decide: a worker pick needs the designer's answer to a decide.` };
  // the decide's own card: the code in its id ("D-T780worker"); an id with no card code ("D42") picks no card's worker
  const own = cardCode(entry.id) === entry.id.toUpperCase() ? "" : cardCode(entry.id); // "D42" is its own code, not a card's
  const about = !!own && codes.filter(Boolean).some(c => own === c.toUpperCase());
  if (!about) return { error: `${entry.id} isn't about ${codes.filter(Boolean).join(" or ")}: a worker pick needs a decide whose id names the card (D-${codes.filter(Boolean)[0] ?? "T…"}worker). ${ask}` };
  // its newest answer on the board's bell for this project, by the bell's own order (one file, appended to: a clock
  // that moves back can't reorder it); a line naming another project is that one's, one naming none still counts, so it
  // can't be skipped; and the one the ledger recorded
  const here = path.resolve(project);
  const lastAt = bells.findLastIndex(b => b?.kind === "answer" && String(b.id ?? "").toLowerCase() === want && (b.project == null || b.project === here));
  const last = bells[lastAt];
  const words = String(last?.text ?? "").replace(/\s+/g, " ").trim();
  if (!words) return { error: `${entry.id} has no answer from the designer on the board's bell: a worker pick needs their own answer. ${ask}` };
  if (last.designer !== true) return { error: `${entry.id}'s answer didn't come from the board page (no designer stamp on its bell line). ${ask}` };
  const option = typeof last.option === "string" ? last.option.replace(/\s+/g, " ").trim() : "";
  if (!option) return { error: `${entry.id}'s answer isn't one of its options pressed on the board ("${words}"): written words pick no worker. ${ask}` };
  if (words !== option) return { error: `${entry.id}'s answer is its option with notes ("${words}"): the notes may change it, so it picks no worker. ${ask}` };
  // the same words, bar the " · Images: <paths>" `ringmaster answer` adds for an answer's pictures
  const recorded = entry.answer.replace(/\s+/g, " ").trim().replace(/ · Images: .*$/, "");
  if (recorded !== words) return { error: `${entry.id}'s answer in the ledger ("${entry.answer}") isn't the designer's newest on the board ("${words}"). ${ask}` };
  // pressed on this project's board (two unregistered checkouts of one name share a state folder) and for this card's words
  if (last.project !== here) return { error: `${entry.id}'s press on the board wasn't for this project (${here}). ${ask}` };
  if (last.card !== own) return { error: `${entry.id} was pressed when ${own} wasn't on the board, so the press can't say which card it chose for. ${ask}` };
  // the card as the page showed it, not as it was stored when the answer came in (T782 round 6)
  if (last.decideChanged) return { error: `${entry.id}'s question or options changed between the designer opening it and pressing its option. ${ask}` };
  if (!last.cardDigest) return { error: `${entry.id}'s press doesn't say which version of ${own} the board showed (a page from before an update, or ${own} wasn't on it): reload the board and ask again. ${ask}` };
  if (!card || last.cardDigest !== cardDigest(card)) return { error: `${own}'s text or images changed since the designer saw it and pressed ${entry.id}'s option. ${ask}` };
  // off the queue since the press: a cancel line after it on the bell for this project (one naming another project is
  // that one's, round 4; one naming none still counts), or a next unqueue entry from after its time (a
  // time either can't read counts as after); queued again, the designer is asked again
  const pressedAt = Date.parse(last.at) || 0, after = at => (Date.parse(at) || Infinity) >= pressedAt;
  if (bells.slice(lastAt + 1).some(b => b?.kind === "cancel" && String(b.id ?? "").toUpperCase() === own && (b.project == null || b.project === here)) || unqueued.some(u => String(u?.id ?? "").toUpperCase() === own && after(u.unqueued?.at)))
    return { error: `${own} came off the queue after the designer pressed ${entry.id}'s option, so that press doesn't pick for it now. ${ask}` };
  const worker = workerOf(option);
  if (worker.error) return { error: `${entry.id}'s option: ${worker.error}` };
  if (!worker.agent) return { error: `${entry.id}'s option ("${option}") names no worker (no [worker: …] tag at its end). ${ask}` };
  if (worker.agent !== agent) return { error: `${entry.id}'s option picks ${workerNames[worker.agent] ?? worker.agent}, not ${requested} ("${option}").` };
  const m = String(model ?? "").toLowerCase();
  if (worker.model && m && worker.model !== m) return { error: `${entry.id}'s option names the model ${worker.model}, not ${m} ("${option}").` };
  const press = checkPress("pm-config", pressHome(project), { id: entry.id, words, card });
  if (!press.ok) return { error: `${press.why}. ${ask}` };
  return { entry, option, worker, words, namesModel: !!worker.model && (!m || worker.model === m) };
}

/** A card's text and images, as a short digest (T782 back 3): a decide's pick holds for the card as it was when the
 *  designer pressed. */
const digest = v => crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);
export const cardDigest = card => digest([String(card?.text ?? ""), card?.images ?? []]);
/** What the board page shows of a decide and the card its id names (T782 round 6), as "<card digest>.<decide digest>":
 *  the state carries it (state.mjs cardRevs) and the page sends it back with the answer (board/actions.mjs pressed). */
export const shownRev = (card, decide) => `${cardDigest(card)}.${digest([String(decide?.q ?? ""), decide?.options ?? []])}`;

/** A bell's lines; a missing bell is none, but one that can't be read, or a line that isn't JSON, throws: a withdrawn
 *  answer in it can't be ruled out, so a decide pick fails closed. */
export const bellLines = f => {
  let text;
  try { text = fs.readFileSync(f, "utf8"); } catch (e) { if (e.code === "ENOENT") return []; throw new Error(`${f} can't be read (${e.code ?? e.message})`); }
  return text.split("\n").filter(l => l.trim()).map((l, i) => { try { return JSON.parse(l); } catch { throw new Error(`${f} line ${i + 1} isn't JSON`); } });
};
/** `next unqueue`'s list; missing is none, but one that can't be read or isn't a list throws, as a bell does. */
const unqueuedList = f => {
  let text;
  try { text = fs.readFileSync(f, "utf8"); } catch (e) { if (e.code === "ENOENT") return []; throw new Error(`${f} can't be read (${e.code ?? e.message})`); }
  let list;
  try { list = JSON.parse(text); } catch { throw new Error(`${f} isn't JSON`); }
  if (!Array.isArray(list)) throw new Error(`${f} isn't a list`);
  return list;
};
/** The bell the board writes for this project now (board/actions.mjs bellFile): the data folder's once the project is
 *  registered in the machine config, the harness's state folder before. The other is never read for a pick: a data bell
 *  of an unregistered project is the repo's file, not the board's. */
export const boardBell = ({ project = PROJECT, data = DATA, state = STATE, machine = MACHINE_FILE } = {}) => {
  // a machine config that's missing registers nothing; one that can't be read or parsed throws, so a registered project
  // can't fall back to its older state-folder bell (a decide pick fails closed)
  let text;
  try { text = fs.readFileSync(machine, "utf8"); } catch (e) { if (e.code === "ENOENT") return `${state}/bell.jsonl`; throw new Error(`${machine} can't be read (${e.code ?? e.message})`); }
  let projects;
  try { projects = JSON.parse(text).projects ?? []; } catch { throw new Error(`${machine} isn't JSON`); }
  if (!Array.isArray(projects)) throw new Error(`${machine}'s projects isn't a list`);
  return projects.some(r => path.resolve(r) === path.resolve(project)) ? `${data}/bell.jsonl` : `${state}/bell.jsonl`;
};
/** The ledger, the board's bell and `next unqueue`'s list workerDecide reads, or { error } when the bell can't be read whole. */
export const decideSources = () => {
  try { return { sections: readLedger(LEDGER), bells: bellLines(boardBell()), unqueued: unqueuedList(`${DATA}/unqueued.json`) }; }
  catch (e) { return { error: `the designer's answers can't be read whole: ${e.message}` }; }
};

/**
 * A taken card's worker at a fresh start (T782): a pick set from a decide (`pickDecide`, by `next pick`) counts only while
 * that decide still holds for the card as it is now (workerDecide: the designer's press stamps the card's text). Otherwise the card
 * goes back to the board default: its agent, model, effort and pick marks dropped, with `why` saying so. So does one marked
 * as picked by the designer in New task or in a thread whose press isn't signed (T803).
 */
export function heldPick(card, sources = decideSources()) {
  if (!card?.pickDecide) {
    if (card?.agentBy !== "designer" && card?.modelBy !== "designer") return { card };
    const { agent, model, effort, agentBy: _ab, modelBy: _mb, ...rest } = card;
    const press = checkPress("pm-config", pressHome(), { task: { id: card.id, text: card.question ? taskFrom(card.question) : card.text, pick: { agent, model, effort } } });
    return press.ok ? { card } : { card: rest, why: `${card.id}'s worker pick doesn't count, so it starts on the board default: ${press.why}` };
  }
  // the same cards next pick refuses: a closed or finished card has nothing to start, a renamed one isn't the decide's card
  const gone = card.closed ? "it is closed" : card.finished ? "it is finished" : card.was ? `it was taken as ${card.was}` : "";
  const ok = gone ? { error: gone } : sources.error ? { error: sources.error } : workerDecide({ ...sources, id: card.pickDecide, agent: card.agent, model: card.model, codes: [card.id], card });
  // still that worker, but the option no longer names the designer's model: the model goes, the worker stays
  if (!ok.error && card.modelBy === "designer" && !ok.namesModel) {
    const { model: _m, modelBy: _mb, ...rest } = card;
    return { card: rest, why: `${card.id}'s model ${card.model} isn't named in ${card.pickDecide}'s option any more, so it starts on ${card.agent}'s default model` };
  }
  // pressed again for a named model the card doesn't carry: the pick is the designer's old one, so record it again
  if (!ok.error && ok.worker.model && card.model !== ok.worker.model) ok.error = `${card.pickDecide}'s option now names the model ${ok.worker.model}: run next pick again`;
  if (!ok.error) return { card };
  const { agent: _a, agentBy: _ab, model: _m, modelBy: _mb, effort: _e, pickDecide: _d, ...rest } = card;
  return { card: rest, why: `${card.id}'s worker pick from ${card.pickDecide} no longer holds, so it starts on the board default: ${ok.error}` };
}

/** Builds a PATH that also covers common user-local / mise / Homebrew install dirs (systemd services have a minimal PATH). */
export function augmentedPath(extraPath = "", basePath = process.env.PATH || "", home = os.homedir()) {
  const dirs = [
    ...(extraPath ? String(extraPath).split(path.delimiter) : []),
    ...(basePath ? String(basePath).split(path.delimiter) : []),
    path.join(home, ".local", "bin"),
    path.join(home, ".local", "share", "mise", "shims"),
    path.join(home, ".local", "share", "mise", "installs", "claude", "latest"),
    path.join(home, ".local", "share", "mise", "installs", "antigravity-cli", "latest"),
    path.join(home, ".local", "share", "mise", "installs", "codex", "latest", "bin"),
    path.join(home, ".gemini", "antigravity-cli", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ].filter(Boolean);
  return [...new Set(dirs)].join(path.delimiter);
}

/** Checks whether a CLI binary is runnable on the augmented PATH. */
function hasBin(bin, extraPath = "") {
  if (!bin) return false;
  const r = spawnSync("bash", ["-c", 'type -P -- "$1" >/dev/null 2>&1', "--", bin], {
    encoding: "utf8",
    timeout: 3000,
    env: { ...process.env, PATH: augmentedPath(extraPath) },
  });
  return r.status === 0;
}

let cached = null;
const CACHE_MS = 60_000;

/**
 * Detects which PM-capable harnesses are installed on this machine.
 * Cached for 60 s so `readState()` stays fast; pass `{ fresh: true }` to bypass cache.
 */
export function detectHarnesses({ fresh = false, now = Date.now(), extraPath = "" } = {}) {
  if (!fresh && cached && cached.extraPath === extraPath && now - cached.at < CACHE_MS) return cached.value;
  const value = {
    claude: hasBin(process.env.CLAUDE_BIN || "claude", extraPath),
    codex: hasBin(process.env.CODEX_BIN || "codex", extraPath),
    agy: hasBin(process.env.AGY_BIN || "agy", extraPath),
  };
  cached = { at: now, extraPath, value };
  return value;
}

/** Clears the harness detection cache (tests). */
export function clearHarnessCache() { cached = null; }

if (isMain(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "get") {
    const i = rest.indexOf("--data");
    const dataDir = i >= 0 && rest[i + 1] ? rest[i + 1] : DATA;
    console.log(JSON.stringify(pmConfigOf(dataDir)));
  } else if (cmd === "harness-path") {
    console.log(augmentedPath());
  } else if (cmd === "harnesses") {
    console.log(JSON.stringify(detectHarnesses({ fresh: true })));
  } else if (cmd === "worker-harness") {
    const di = rest.indexOf("--data");
    const dataDir = di >= 0 && rest[di + 1] ? rest[di + 1] : DATA;
    const pi = rest.indexOf("--pm");
    const pmHarness = pi >= 0 && rest[pi + 1] ? rest[pi + 1] : "";
    const ci = rest.indexOf("--card");
    let res;
    const options = { dataDir, pmHarness, cardAgent: ci < 0 ? "" : rest[ci + 1], cardPick: rest.includes("--picked"), codexBudget: rest.includes("--budget") };
    const check = rest.find(arg => arg.startsWith("--fresh="));
    try {
      res = !check ? resolveWorkerHarness(options) : freshWorker({
        ...options, name: check.slice("--fresh=".length), override: process.env.AGENT, designer: rest.includes("--designer"),
      });
    }
    catch (error) { console.error(error.message); process.exit(2); }
    if (rest.includes("--tsv")) console.log(`${res.agent}\t${res.source}`);
    else console.log(JSON.stringify(res));
  } else {
    console.error("usage: pm-config.mjs get [--data <dir>] | harnesses | worker-harness [--data <dir>] [--pm <harness>] [--card <agent>] [--picked] [--budget] [--tsv]");
    process.exit(2);
  }
}
