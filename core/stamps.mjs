#!/usr/bin/env node
// Card stamps (T467): what each card launch was opened with, and how the designer's looks on the card were answered.
//
// Every `ringmaster team` start or resume of a task (core/team.sh; not WAIT, not task "-") puts one event on the metrics
// log (core/metrics-events.mjs):
//
//   {at, kind: "launched", codes, member, branch, agent, model, modelFrom, effort, effortFrom, why?, tier, resume,
//    experiment?, side?, sideRan?, touches?}
//
// - model/effort: what the launch passed (MODEL=, EFFORT=, the card's pick, the S default; agy's resolved id), null when
//   nothing was passed and the agent picks its own. What the replies actually ran on is in stats/<ID>.json's `stamp`
//   (core/stats.mjs), read from the transcript at done.
// - modelFrom/effortFrom (SOURCES): tier (the S card's Sonnet), card (the pick queued with `next add --model/--effort`),
//   pm (MODEL=/EFFORT= on the command line), recorded (a resumed agy conversation's own model),
//   default-opus (a Claude member with no model named opens on Opus, T562), default (none given: agy's own Gemini).
// - why: PICK_WHY=, the PM's reason for an override; kept only when a source is pm (null, with a warning, when not given).
// - experiment, side: an E1 card's experiment and the side it was assigned (core/experiments.mjs, T474), else EXPERIMENT=,
//   SIDE= as given; each only when well formed (TAG). sideRan: the side an E1 card ran when the PM's SIDE= overrode it
//   (why: its PICK_WHY=, kept with it).
// - touches: the files its briefs name, wherever they are kept (T962): a later start is checked against them
//   (core/tiers.mjs refuseOverlap). Left out when they name none.
//
//   node core/stamps.mjs launch <json>   team.sh's stamp: {tasks, branch, …launchEvent's fields}; the codes are read from
//                                        the tasks as teamPick reads them. Never exits non-zero: a stamp can't fail a launch.
import fs from "node:fs";
import { isMain } from "./queue-lib.mjs";

export const SOURCES = ["tier", "card", "pm", "recorded", "default-opus", "default"];
/** An experiment or side name: a letter or digit, then up to 31 of letters, digits, _ . - */
export const TAG = /^[A-Za-z0-9][\w.-]{0,31}$/;

const orNull = (v) => (v === undefined || v === null || v === "" ? null : v);

/** The `launched` event for one launch. A source that isn't one of SOURCES reads default; a bad experiment or side is
 *  dropped with a warning; a pm source with no why warns and records why null. */
export function launchEvent({ codes = [], member, branch, agent, model, modelFrom, effort, effortFrom, why, tier, experiment, side, sideRan, resume, touches } = {}, warn = (m) => console.error(m)) {
  const from = (f) => (SOURCES.includes(f) ? f : "default");
  const e = {
    kind: "launched", codes: [...new Set(codes)], member: orNull(member), branch: orNull(branch), agent: orNull(agent) ?? "claude",
    model: orNull(model), modelFrom: from(modelFrom), effort: orNull(effort), effortFrom: from(effortFrom), tier: orNull(tier), resume: Boolean(resume),
  };
  if (e.modelFrom === "pm" || e.effortFrom === "pm") {
    e.why = orNull(String(why ?? "").trim());
    if (!e.why) warn(`ringmaster team: warning: ${[e.modelFrom === "pm" && "MODEL=", e.effortFrom === "pm" && "EFFORT="].filter(Boolean).join(" and ")} with no PICK_WHY: the launch is stamped with no reason (PICK_WHY="<why>" gives one)`);
  }
  for (const [k, v] of [["experiment", experiment], ["side", side], ["sideRan", sideRan]]) {
    if (orNull(v) === null) continue;
    if (TAG.test(String(v))) e[k] = String(v);
    else warn(`ringmaster team: warning: ${k === "sideRan" ? "SIDE" : k.toUpperCase()}=${v} isn't a name (a letter or digit, then up to 31 of letters, digits, _ . -): not recorded`);
  }
  // an override of the experiment's side keeps its reason (an override of the model or effort already has)
  if (e.sideRan && !("why" in e)) e.why = orNull(String(why ?? "").trim());
  if (Array.isArray(touches) && touches.length) e.touches = touches;
  return e;
}

/** The card's launches (events naming `id` in their codes), oldest first. */
export const stampFor = (events, id) => events.filter(e => e?.kind === "launched" && Array.isArray(e.codes) && e.codes.includes(id)).sort((a, b) => String(a.at).localeCompare(String(b.at)));

/** The events log's lines (core/metrics-events.mjs) in data folder `dataDir`, bad lines dropped. */
export function readEvents(dataDir) {
  let text = "";
  try { text = fs.readFileSync(`${dataDir}/metrics/events.jsonl`, "utf8"); } catch { return []; }
  return text.split("\n").map(l => { try { return l ? JSON.parse(l) : null; } catch { return null; } }).filter(Boolean);
}

/**
 * Each answered look (id L…) with a card code, oldest first: { at, id, code, verdict: "Good" | "Needs work", model,
 * effort, experiment, side }. Model and effort: the card's stats stamp (statsById[code].stamp: what its replies ran on),
 * else its latest launch before the answer. A send-back's look (`sendBack: true`, T485) is left out.
 */
export function lookVerdicts(events, statsById = {}) {
  const out = [];
  for (const e of events) {
    if (e?.kind !== "answered" || !/^L/.test(String(e.id ?? "")) || !e.code || typeof e.approved !== "boolean" || e.sendBack) continue;
    const at = e.answered ?? e.at;
    const s = statsById[e.code]?.stamp;
    const launch = stampFor(events, e.code).filter(l => String(l.at) <= String(at)).at(-1);
    out.push({
      at, id: e.id, code: e.code, verdict: e.approved ? "Good" : "Needs work",
      model: s?.model ?? launch?.model ?? null, effort: s?.effort ?? launch?.effort ?? null,
      experiment: s?.experiment ?? launch?.experiment ?? null, side: s?.side ?? launch?.side ?? null,
    });
  }
  return out.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

async function main() {
  const [cmd, json] = process.argv.slice(2);
  if (cmd !== "launch") { console.error("usage: node core/stamps.mjs launch <json>"); return; }
  const o = JSON.parse(json ?? "");
  const { DATA } = await import("./paths.mjs");
  // the codes as teamPick reads them (core/tiers.mjs): each task's own, else the branch's. A resume's task that names none
  // keeps the cards of the branch's launch before it (T923): its brief may be gone from the branch, and the branch's name
  // can hold another card, an S one that merges with no decide or look
  const { assignedCodes, launchTouches, readTask } = await import("./tiers.mjs");
  const { branchCodes } = await import("./board/origins.mjs");
  const tasks = (o.tasks ?? []).filter(t => t && t !== "-");
  const other = (o.resume && assignedCodes(o.branch)) || branchCodes(o.branch);
  const codes = tasks.flatMap(t => { const r = readTask(t, o.branch); return r.codes.length ? r.codes : other; });
  const { append } = await import("./metrics-events.mjs");
  append(DATA, launchEvent({ ...o, codes: codes.length ? codes : other, touches: launchTouches(o.branch, tasks) }));
}
if (isMain(import.meta.url)) main().catch(e => { try { console.error(`ringmaster team: warning: the launch wasn't stamped (${e?.message ?? e})`); } catch {} }).finally(() => { process.exitCode = 0; });
