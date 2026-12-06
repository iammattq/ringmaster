#!/usr/bin/env node
// Experiment sides (T474): the launcher, not the PM, puts each fresh V or L card on a side of experiment E1 (does a
// self-check block in the opening prompt cut send-backs?). Spec: https://claude.ai/code/artifact/5ee9f101-dafe-4ac3-a6ab-559ff7bf31b1
//
// - Assignment: blocks of 4 per tier in launch order; a card takes sha256("E1:"+id)'s side (its first byte mod 2)
//   unless that side already has 2 in its block, then the other. Kept in <data>/experiments/E1.json, so every later
//   launch of the card (a resume, a new conversation, a send-back) keeps it. S, H and untiered cards get no side.
//   team.sh runs `launch` under a flock on <data>/experiments/E1.lock, so two launches at once never share a block count.
// - A PM override (SIDE= with PICK_WHY=, on a fresh launch) changes the block the member gets (`sideRan`), never the side
//   the card is analysed on; it is listed in E1.json's `overrides`.
// - The readout pools every registered project (each balanced within itself and its tier). A card is measured once its
//   taken.json entry has `finished`; send-backs are its `back` events without `notice`, first pass is none, cost is
//   stats/<ID>.json's (null: unknown). Until the minimum sample it shows only counts, the override rate and the stop
//   state; once the stop rule fires it shows the numbers and no new card is assigned.
//
// E1.json: { v: 1, cards: [{id, tier, side, preferred, block, at}], overrides: [{id, side, sideRan, why, at}],
//            stopped?: {at, rule} }
//
//   node core/experiments.mjs launch --code <ID> --tier <V|L|S|H|-> [--side <s>] [--why <w>] [--fresh]
//        team.sh's call: prints the experiment, the side, the side run, then (a fresh launch run on check) the block.
//        Prints nothing for a card with no side. Never exits non-zero: a bad file or --side warns once.
//   node core/experiments.mjs readout [E1] [--json]   `ringmaster experiment`: every registered project's sample
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isMain } from "./queue-lib.mjs";

const BLOCK_TEXT = {
  all: "Self-check before you report done: check every Done = line on your branch's head by running or looking, not by assuming.",
  V: "Check each frame you changed against the look or mockup the card was briefed with.",
  end: "In your report add a Self-check: list with each Done line, pass or fail, and how you checked. Fix what fails first.",
};

export const EXPERIMENTS = {
  E1: {
    id: "E1",
    what: "a self-check block in the opening prompt",
    tiers: ["V", "L"],
    sides: ["check", "plain"],
    treated: "check",
    block: 4,
    /** The self-check block for a card of `tier`. */
    text: (tier) => [BLOCK_TEXT.all, tier === "V" ? BLOCK_TEXT.V : "", BLOCK_TEXT.end].filter(Boolean).join(" "),
    minDays: 14,
    minCards: 60,
    stopAfter: 30,
    stopCost: 0.25,
    stopRule: "check's cost per card more than 25% over plain's, with 30 finished a side",
    // D-T474measure A: send-backs per card decide; first pass is shown beside them
    verdict: { pass: 1.2, fail: 1.44, baseline: 1.6, costUp: 0.1 },
  },
};

const ID = /^[A-Z]{1,4}\d+[a-z]?$/;

/** The side `id` would take with room: the first byte of sha256("<exp>:<id>") mod 2. */
export function hashSide(exp, id, sides = EXPERIMENTS[exp]?.sides ?? ["check", "plain"]) {
  return sides[createHash("sha256").update(`${exp}:${id}`).digest()[0] % 2];
}

/** An empty state file's contents. */
export const emptyState = () => ({ v: 1, cards: [], overrides: [] });

/**
 * The card's entry: the stored one for a known id; a new one (added to `state.cards`) for a new card of one of the
 * experiment's tiers, while no stop has fired; null otherwise.
 */
export function assign(state, { id, tier }, def = EXPERIMENTS.E1, now = new Date()) {
  const known = state.cards.find(c => c.id === id);
  if (known) return known;
  if (!id || !def.tiers.includes(tier) || state.stopped) return null;
  const mine = state.cards.filter(c => c.tier === tier);
  const block = Math.floor(mine.length / def.block);
  const inBlock = mine.filter(c => c.block === block);
  const preferred = hashSide(def.id, id, def.sides);
  const half = def.block / 2;
  const side = inBlock.filter(c => c.side === preferred).length < half ? preferred : def.sides.find(s => s !== preferred);
  const entry = { id, tier, side, preferred, block, at: now.toISOString() };
  state.cards.push(entry);
  return entry;
}

/** The side the card last ran (its latest override's), else its side. */
export const sideRan = (state, entry) => state.overrides.filter(o => o.id === entry.id).at(-1)?.sideRan ?? entry.side;

/** A state file read and checked: { state } or { error } (a missing file is an empty state). */
export function readState(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (e) { return e?.code === "ENOENT" ? { state: emptyState() } : { error: e.message }; }
  try {
    const s = JSON.parse(text);
    if (!s || !Array.isArray(s.cards) || !s.cards.every(c => c && typeof c.id === "string" && typeof c.side === "string")) return { error: "not an experiment file" };
    return { state: { ...s, overrides: Array.isArray(s.overrides) ? s.overrides : [] } };
  } catch (e) { return { error: e.message }; }
}

const writeState = (file, state) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n");
  fs.renameSync(tmp, file);
};

const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fallback; } };
const readLines = (f) => { let t = ""; try { t = fs.readFileSync(f, "utf8"); } catch { return []; } return t.split("\n").map(l => { try { return l ? JSON.parse(l) : null; } catch { return null; } }).filter(Boolean); };

/** One project's experiment inputs, from its data folder: { name, state, taken, events, stats }. */
export function loadProject(name, data, def = EXPERIMENTS.E1) {
  const r = readState(`${data}/experiments/${def.id}.json`);
  const state = r.state ?? emptyState();
  const taken = readJson(`${data}/taken.json`, []);
  const events = readLines(`${data}/metrics/events.jsonl`).filter(e => e.kind === "back");
  const stats = {};
  for (const c of state.cards) { const s = readJson(`${data}/stats/${c.id}.json`, null); if (s) stats[c.id] = s; }
  return { name, state, taken: Array.isArray(taken) ? taken : [], events, stats, ...(r.error ? { error: r.error } : {}) };
}

const round = (n, d = 2) => (n === null ? null : Math.round(n * 10 ** d) / 10 ** d);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Send-backs per card, first pass and cost per card over measured cards. */
function measure(cards) {
  const known = cards.filter(c => c.cost !== null);
  return {
    cards: cards.length,
    sendBacksPerCard: round(mean(cards.map(c => c.sendBacks))),
    firstPass: round(mean(cards.map(c => (c.sendBacks === 0 ? 1 : 0)))),
    costPerCard: round(mean(known.map(c => c.cost))),
    costUnknown: cards.length - known.length,
  };
}

/**
 * The experiment's readout over `projects` (loadProject's). Below the minimum sample (and with no stop): only counts per
 * tier and side, the override rate and the stop state. Past it, or stopped: the measures per side (pooled over
 * finished cards, so weighted by finished) and per tier, and the verdict.
 */
export function readout(def, projects, now = new Date()) {
  const counts = Object.fromEntries(def.tiers.map(t => [t, Object.fromEntries(def.sides.map(s => [s, { assigned: 0, finished: 0, overrides: 0 }]))]));
  const measured = [];
  let firstAt = null, overridden = 0, assigned = 0, stored = null;
  for (const p of projects) {
    const { state } = p;
    if (state.stopped && !stored) stored = state.stopped;
    const over = new Set(state.overrides.map(o => o.id));
    for (const c of state.cards) {
      const n = counts[c.tier]?.[c.side];
      if (!n) continue;
      assigned++; n.assigned++;
      if (!firstAt || c.at < firstAt) firstAt = c.at;
      if (over.has(c.id)) { overridden++; n.overrides++; }
      const t = p.taken.find(x => x?.id === c.id);
      if (!t?.finished) continue;
      n.finished++;
      const cost = typeof p.stats[c.id]?.cost === "number" ? p.stats[c.id].cost : null;
      measured.push({ project: p.name, id: c.id, tier: c.tier, side: c.side, sendBacks: p.events.filter(e => e.code === c.id && !e.notice).length, cost });
    }
  }
  const finished = Object.fromEntries(def.sides.map(s => [s, measured.filter(c => c.side === s).length]));
  const bySide = Object.fromEntries(def.sides.map(s => [s, measure(measured.filter(c => c.side === s))]));
  const [treated, control] = [def.treated, def.sides.find(s => s !== def.treated)];
  const days = firstAt ? Math.floor((now - new Date(firstAt)) / 86_400_000) : 0;
  const halvesIn = def.sides.every(s => finished[s] >= def.stopAfter);
  const costUp = (a, b) => (a !== null && b !== null && b > 0 ? a / b - 1 : null);
  const up = costUp(bySide[treated].costPerCard, bySide[control].costPerCard);
  const fired = Boolean(stored) || (halvesIn && up !== null && up > def.stopCost);
  const met = days >= def.minDays && def.sides.every(s => finished[s] >= def.minCards);
  const out = {
    experiment: def.id, projects: projects.map(p => p.name), firstAt, days,
    sample: { minDays: def.minDays, minCards: def.minCards, met },
    counts, finished, overrideRate: assigned ? round(overridden / assigned) : null,
    stop: { fired, rule: def.stopRule, ...(stored ? { at: stored.at } : {}) },
  };
  if (!met && !fired) return out;
  out.measures = { ...bySide, byTier: Object.fromEntries(def.tiers.map(t => [t, Object.fromEntries(def.sides.map(s => [s, measure(measured.filter(c => c.side === s && c.tier === t))]))])) };
  const v = def.verdict, sb = bySide[treated].sendBacksPerCard;
  out.verdict = fired ? "stopped"
    : sb !== null && sb > v.fail ? "fail"
      : sb !== null && sb <= v.pass && up !== null && up <= v.costUp ? "pass"
        : "not decided";
  return out;
}

/** The readout as text. */
export function readoutText(def, r) {
  const L = [`${def.id}: ${def.what} (${def.sides.join(" vs ")}), ${r.projects.length} project${r.projects.length === 1 ? "" : "s"}`];
  L.push(r.firstAt ? `first assignment ${r.firstAt.slice(0, 10)}, ${r.days} day${r.days === 1 ? "" : "s"} ago` : "no card assigned yet");
  for (const t of Object.keys(r.counts)) L.push(`  ${t}: ${Object.entries(r.counts[t]).map(([s, n]) => `${s} ${n.assigned} assigned, ${n.finished} finished${n.overrides ? `, ${n.overrides} overridden` : ""}`).join(" · ")}`);
  L.push(`overrides: ${r.overrideRate === null ? "none yet" : `${Math.round(r.overrideRate * 100)}% of cards`}`);
  L.push(`stop rule (${r.stop.rule}): ${r.stop.fired ? "FIRED: no new card is assigned" : "not fired"}`);
  if (!r.measures) {
    L.push(`minimum sample not met (${def.minDays} days and ${def.minCards} finished a side: ${Object.entries(r.finished).map(([s, n]) => `${s} ${n}`).join(", ")}): no measures shown until then`);
    return L.join("\n");
  }
  const m = (x) => `send-backs per card ${x.sendBacksPerCard ?? "-"} · first pass ${x.firstPass === null ? "-" : Math.round(x.firstPass * 100) + "%"} · cost per card ${x.costPerCard === null ? "unknown" : "$" + x.costPerCard.toFixed(2)}${x.costUnknown ? ` (${x.costUnknown} unknown)` : ""} · ${x.cards} cards`;
  for (const s of Object.keys(r.finished)) L.push(`${s}: ${m(r.measures[s])}`);
  for (const t of Object.keys(r.measures.byTier)) for (const s of Object.keys(r.finished)) L.push(`  ${t} ${s}: ${m(r.measures.byTier[t][s])}`);
  const v = def.verdict;
  L.push(`verdict: ${r.verdict} (${def.treated} passes at ${v.pass} send-backs per card or fewer with cost at most ${v.costUp * 100}% up, fails above ${v.fail}; baseline ${v.baseline})`);
  return L.join("\n");
}

function args(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--fresh" || a === "--json") o[a.slice(2)] = true;
    else if (a.startsWith("--")) o[a.slice(2)] = argv[++i] ?? "";
    else o._.push(a);
  }
  return o;
}

/** Every registered project plus this one: [{name, data}], each data folder once. */
async function allProjects() {
  const { MACHINE, PROJECT, projectPaths } = await import("./paths.mjs");
  const seen = new Set(), out = [];
  for (const root of [...(MACHINE.projects ?? []), PROJECT].filter(Boolean)) {
    if (!fs.existsSync(root)) continue;
    const p = projectPaths(root);
    if (!p.data || seen.has(p.data)) continue;
    seen.add(p.data); out.push({ name: p.name, data: p.data });
  }
  return out;
}

async function launch(o, warn) {
  const def = EXPERIMENTS.E1;
  const id = String(o.code ?? ""), tier = String(o.tier ?? "");
  if (!ID.test(id)) return;
  const { DATA } = await import("./paths.mjs");
  const file = `${DATA}/experiments/${def.id}.json`;
  const r = readState(file);
  if (r.error) { warn(`ringmaster team: warning: ${file} can't be read (${r.error}): ${id} gets no ${def.id} side`); return; }
  const { state } = r;
  let changed = false;
  let entry = state.cards.find(c => c.id === id) ?? null;
  if (!entry && o.fresh && def.tiers.includes(tier)) {
    // the stop rule over every project, once, before the first card it would stop
    if (!state.stopped) {
      try {
        const projects = (await allProjects()).map(p => (p.data === DATA ? { ...loadProject(p.name, p.data, def), state } : loadProject(p.name, p.data, def)));
        if (!projects.some(p => p.state === state)) projects.push({ name: "", state, taken: [], events: [], stats: {} });
        const rd = readout(def, projects);
        if (rd.stop.fired) { state.stopped = { at: new Date().toISOString(), rule: def.stopRule }; changed = true; }
      } catch (e) { warn(`ringmaster team: warning: ${def.id}'s stop rule wasn't checked (${e?.message ?? e})`); }
    }
    entry = assign(state, { id, tier }, def);
    if (entry) changed = true;
  }
  if (!entry) { if (changed) writeState(file, state); return; }
  const want = o.side === undefined ? "" : String(o.side);
  if (want && want !== sideRan(state, entry)) {
    if (!def.sides.includes(want)) warn(`ringmaster team: warning: SIDE=${want} isn't a side of ${def.id} (${def.sides.join(", ")}): ${id} runs ${sideRan(state, entry)}`);
    else if (!o.fresh) warn(`ringmaster team: warning: SIDE=${want} changes only a fresh launch's opening prompt: ${id} resumes as it ran (${sideRan(state, entry)})`);
    else {
      const why = String(o.why ?? "").trim() || null;
      if (!why) warn(`ringmaster team: warning: SIDE=${want} with no PICK_WHY: the override is recorded with no reason (PICK_WHY="<why>" gives one)`);
      state.overrides.push({ id, side: entry.side, sideRan: want, why, at: new Date().toISOString() });
      changed = true;
    }
  }
  if (changed) writeState(file, state);
  const ran = sideRan(state, entry);
  const lines = [def.id, entry.side, ran];
  if (o.fresh && ran === def.treated) lines.push(def.text(entry.tier));
  console.log(lines.join("\n"));
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const o = args(rest);
  const warn = (m) => console.error(m);
  if (cmd === "launch") {
    try { await launch(o, warn); } catch (e) { warn(`ringmaster team: warning: no experiment side (${e?.message ?? e})`); }
    process.exitCode = 0;
    return;
  }
  if (cmd === "readout") {
    const name = o._[0] ?? "E1", def = EXPERIMENTS[name];
    if (!def || o._.length > 1) { console.error("usage: ringmaster experiment [E1] [--json]"); process.exit(2); }
    const projects = (await allProjects()).map(p => loadProject(p.name, p.data, def));
    for (const p of projects) if (p.error) console.error(`ringmaster experiment: warning: ${p.name}'s ${def.id}.json can't be read (${p.error}): left out`);
    const r = readout(def, projects.filter(p => !p.error));
    console.log(o.json ? JSON.stringify(r, null, 2) : readoutText(def, r));
    return;
  }
  console.error("usage: node core/experiments.mjs launch --code <ID> --tier <V|L|S|H|-> [--side <s>] [--why <w>] [--fresh] | readout [E1] [--json]");
  process.exit(2);
}
if (isMain(import.meta.url)) main();
