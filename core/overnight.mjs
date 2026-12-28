#!/usr/bin/env node
// The overnight switch: while the designer has it on, a finished card that others wait on lands without their Merge, when
// it is the kind of card they'd wave through. Everything else waits for them, as by day.
//
//   ringmaster overnight on [--until HH:MM]   the designer's alone; off by itself at that time (08:00 with none)
//   ringmaster overnight off                  anyone's: nothing more lands on it, a card already in the landing queue included
//   ringmaster overnight                      whether it's on, and what each merge question on the board waits for
//
// It answers nothing in the designer's name and asks nothing of the PM: the watchdog's timer runs `_tick` every 5 minutes,
// which gives each merge question the switch covers to `ringmaster merge <branch> <id> --overnight`. That is the ordinary
// merge (its guard, the PR's checks, the landing queue's whole suite); `refusal` below stands where the designer's answer
// would, asked again as the queue lands the card. An answer the designer gives meanwhile always wins.
//
// The config says which files always wait for the designer (saved games, say): "overnight": { "ask": ["src/sim/save.ts"] }.
// With no list the switch doesn't turn on: nobody has said what is too important to land unseen.
//
// What landed is one question on the board in the morning, each merge with its commit: keep them, or name one to undo.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ANSWERS, CONFIG, NEXT, PROJECT, QUEUE, STATE, memberMarked, needProject } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { withAnswerLock } from "./answer-lock.mjs";
import { branchCodes } from "./board/origins.mjs";
import { recOption } from "./board/rec.mjs";
import { baseOf, inMain, memberBranches } from "./notices.mjs";
import { fullHead, reviewOf } from "./reviewed.mjs";
import { openDisputes, outsideFindings } from "./security-review.mjs";
import { approves, stackOf } from "./stack.mjs";
import { landingOn, readHeld } from "./suite.mjs";
import { branchTier, isGuard, isHarness, isLockfile, matches, pmHold } from "./tiers.mjs";

const FILE = () => `${STATE}/overnight.json`, TRIED = () => `${STATE}/overnight-tried.json`;
const HM = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const clock = (iso) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** The switch while it is on: { since, until }, else null. */
export function switchOn(now = Date.now()) {
  const s = readJson(FILE(), null);
  return s?.on === true && Date.parse(s.until) > now ? s : null;
}
/** What stands on the record in place of the designer's answer: never their words. */
export const overnightWords = () => `Merge (by the overnight switch, turned on ${clock(readJson(FILE(), null)?.since ?? Date.now())})`;

/** The project's list of files that wait for the designer, or null when it has none. */
const askList = (config = CONFIG) => (Array.isArray(config?.overnight?.ask) ? config.overnight.ask.map(String) : null);

/** Words in a merge question that put something to the designer the switch can't answer. */
const DOUBT = /\bgaps?\b|\bknown (?:issue|fault|bug|problem|limit)s?\b|\b(?:not|never) (?:been )?(?:tested|checked|verified|reviewed)\b|\bun(?:tested|checked|verified|reviewed)\b|\bsave(?:d|s)?[ -](?:game|file|data|format)s?\b|\bsaves\b|\bmigrat\w+/i;
const PLAIN_NO = /\bno (?:known |open |remaining )?(?:gaps?|issues?|faults?|bugs?|problems?)\b/gi;

/** Why a merge question's own words need the designer, or "". */
export function askWords(item) {
  if (item.sendBack || item.rule) return "it asks more than whether to merge";
  const options = item.options ?? [], rec = recOption(item.rec, options.length ? options : ["Yes", "No"]) ?? String(item.rec ?? "");
  if (!/^\s*(?:yes,? )?merge\b/i.test(rec) || !approves(rec, item)) return "the PM doesn't recommend a plain merge";
  if (options.filter(o => approves(o, item)).length > 1) return "it offers more than one way to merge";
  const doubt = DOUBT.exec([item.title, item.q, item.rec].join("\n").replace(PLAIN_NO, ""));
  return doubt ? `its question mentions "${doubt[0]}"` : "";
}

/** The cards that can't go on until `branch` lands: queued behind one of its codes, or being built on top of it. */
export function waitingOn(branch, { next = readJson(NEXT, []), members = memberBranches() } = {}) {
  const codes = branchCodes(branch);
  const queued = next.filter(x => { const h = pmHold(x); return [...(h?.after ?? []), ...(h?.stacked ?? [])].some(c => codes.includes(c)); }).map(x => x.id);
  const stacked = members.filter(m => m.branch && m.branch !== branch && baseOf(m.branch) === branch && !inMain(m.branch)).map(m => m.branch);
  return [...queued.filter(Boolean), ...stacked];
}

/**
 * Why the switch doesn't cover the merge question `item` on `branch`, or "" when it does. `queued`: asked again for a card
 * the switch already put in the landing queue, whose reason to land (a card waiting on it) needn't still hold.
 */
export function refusal(branch, item, { queued = false, q = readJson(QUEUE, {}), given = readJson(ANSWERS, {}), now = Date.now() } = {}) {
  if (!switchOn(now)) return "the overnight switch is off";
  const ask = askList();
  if (!ask) return "the project's config has no overnight.ask list";
  if (!landingOn()) return "the project has no landing queue, so nothing would run the whole suite first";
  if (!(q.decide ?? []).some(d => d.id === item.id) || item.branch !== branch) return "it isn't a merge question on this branch";
  if (item.kind === "breaking") return "it is a breaking change";
  const words = askWords(item);
  if (words) return words;
  const beside = [...(q.decide ?? []), ...(q.look ?? [])].filter(x => x.id !== item.id && (x.branch === branch || x.for === item.id));
  if (beside.length) return `${beside.map(x => x.id).join(", ")} is on the board for it too`;
  const tier = branchTier(branch);
  if (tier !== "L") return tier === "V" ? "it changes what you see" : tier === "H" ? "it changes the harness" : "its card has no tier L";
  const head = fullHead(branch);
  if (!head) return "its branch is gone";
  if (reviewOf(branch)?.head !== head) return "the reviewer hasn't passed it at its head";
  // both names of a moved file, and each as it is written: a listed file can't pass under a new one. Throws when git can't say
  const files = execFileSync("git", ["-C", PROJECT, "diff", "--name-only", "--no-renames", "-z", `main...${head}`], { encoding: "utf8" }).split("\0").filter(Boolean);
  if (!files.length) return "it changes nothing";
  const own = files.find(f => ask.some(p => matches(p, f)));
  if (own) return `it changes ${own}, which the project always asks you about`;
  const steers = files.find(f => isGuard(f) || isHarness(f) || isLockfile(f));
  if (steers) return `it changes ${steers}, which steers the checks themselves`;
  const open = openDisputes(branch);
  if (open.length) return `${open.join(", ")}, a safety question, is open`;
  if (outsideFindings(branch, head).length) return "its safety review left points open";
  const stack = stackOf(branch, { q, given });
  if (stack && !stack.gone) return `it is built on ${stack.base}, which isn't in main`;
  if (!queued && !waitingOn(branch).length) return "nothing waits on it";
  return "";
}

/** One pass: each unanswered merge question the switch covers goes to `ringmaster merge`. Returns what each waits for. */
export function tick({ merge = mergeCmd, now = Date.now() } = {}) {
  if (!switchOn(now)) return {};
  const q = readJson(QUEUE, {}), given = readJson(ANSWERS, {}), held = new Set(readHeld().map(h => h.branch)), waits = {};
  for (const d of q.decide ?? []) {
    if (!d.branch || held.has(d.branch) || String(given[d.id] ?? "").trim()) continue;
    try { waits[d.id] = refusal(d.branch, d, { q, given, now }) || merge(d.branch, d.id); }
    catch (e) { waits[d.id] = e.message; }
  }
  writeJson(TRIED(), waits);
  return waits;
}
/** Runs the merge; "" once it's in the landing queue, else what stopped it. */
function mergeCmd(branch, id) {
  const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), "../bin/ringmaster");
  const r = spawnSync(bin, ["merge", branch, id, "--overnight"], { cwd: PROJECT, encoding: "utf8", timeout: 5 * 60_000, env: { ...process.env, RINGMASTER_PROJECT: PROJECT } });
  return r.status === 0 ? "" : (r.stderr || r.error?.message || `exit ${r.status}`).trim().split("\n").at(-1);
}

/** The morning question: each card the switch landed since the designer last answered one, with its commit. */
export function noteLanded({ codes, title, merged, now = new Date() }) {
  return withAnswerLock(QUEUE, () => {
    const q = readJson(QUEUE, {}), given = readJson(ANSWERS, {}) ?? {}, decide = q.decide ?? [];
    let item = decide.find(d => Array.isArray(d.overnight) && !String(given[d.id] ?? "").trim());
    if (!item) {
      const stamp = now.toISOString().replace(/\D/g, "").slice(0, 14);
      item = { id: `D-overnight-${stamp}`, feature: "Overnight", overnight: [], options: ["Keep them all", "Undo one: say which"], rec: "Keep them all", asked: now.toISOString() };
      decide.push(item);
    }
    item.overnight.push({ codes, title, merged });
    item.title = `Merged while you were away: ${item.overnight.flatMap(m => m.codes).join(", ")}`;
    item.q = `The overnight switch merged ${item.overnight.length === 1 ? "this card" : `these ${item.overnight.length} cards`}. Each was reviewed, passed the whole suite, and had other work waiting on it.\n`
      + item.overnight.map(m => `- ${m.codes.join(", ")}: ${m.title}. To undo it: git revert -m 1 ${m.merged}, on a branch, landed like any card.`).join("\n");
    writeJson(QUEUE, { ...q, decide });
    return item.id;
  });
}

const USAGE = "usage: ringmaster overnight [on [--until HH:MM] | off]";
export function command(argv, { now = new Date(), say = console.log } = {}) {
  const [cmd, ...rest] = argv;
  if (cmd === "on") {
    if (process.env.RINGMASTER_PM === "1" || memberMarked()) throw new Error("the switch is the designer's alone to turn on: it stands in for their Merge");
    const at = rest.length === 0 ? "08:00" : rest.length === 2 && rest[0] === "--until" ? rest[1] : "", hm = HM.exec(at);
    if (!hm) throw new Error(USAGE);
    if (!askList()) throw new Error(`first say which files always wait for you, in ${path.join(PROJECT, ".ringmaster/config.json")}: "overnight": { "ask": ["src/saves.ts", "migrations/"] }. An empty list means none do`);
    if (!landingOn()) throw new Error("this project has no landing queue, so nothing would run the whole suite before a merge");
    const until = new Date(now);
    until.setHours(Number(hm[1]), Number(hm[2]), 0, 0);
    if (until <= now) until.setDate(until.getDate() + 1);
    fs.mkdirSync(STATE, { recursive: true });
    writeJson(FILE(), { on: true, since: now.toISOString(), until: until.toISOString() });
    return say(`Overnight merges are on until ${clock(until)}. ringmaster overnight off stops them.`);
  }
  if (cmd === "off" && !rest.length) {
    const s = readJson(FILE(), null);
    if (s) writeJson(FILE(), { ...s, on: false });
    return say("Overnight merges are off.");
  }
  if (cmd !== undefined) throw new Error(USAGE);
  const s = switchOn(now.getTime());
  say(s ? `Overnight merges are on until ${clock(s.until)}.` : "Overnight merges are off.");
  const q = readJson(QUEUE, {}), given = readJson(ANSWERS, {}), tried = readJson(TRIED(), {}), held = new Set(readHeld().map(h => h.branch));
  if (s) for (const d of (q.decide ?? []).filter(x => x.branch && !String(given[x.id] ?? "").trim()))
    say(`  ${d.id}: ${held.has(d.branch) ? "in the landing queue" : refusal(d.branch, d, { q, given, now: now.getTime() }) || tried[d.id] || "goes in at the next pass"}`);
}

if (isMain(import.meta.url)) {
  needProject();
  try { process.argv[2] === "_tick" ? tick() : command(process.argv.slice(2)); }
  catch (e) { console.error(`ringmaster overnight: ${e.message}`); process.exit(e.message.startsWith("usage") ? 2 : 1); }
}
