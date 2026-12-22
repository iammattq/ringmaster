// T834: how long a card usually stays at each of the Flow map's stages, so the map can move it along its lane by time.
// Read from the records that already exist, per board push, never per frame:
//   Building   taken (taken.json `at`), or sent back (events.jsonl `back`), to the member's `done` line led by its code,
//              a question asked on the way included, as the card's own clock has it
//   Review     that `done` to its pull request's opening, a send-back or its approval, the designer's look included; and
//              from another stage, a decide or look asked to its answer. A `done` while the pull request is already open
//              is left out: nothing logs when its checks started over on the new head
//   Checks     the pull request's opening to its next move
//   Landing    approved (`queuedAt`) to the end of the round that settled it (landing-rounds.jsonl)
// A stay under a minute is a card passing through, not a stay to measure: the map has hardly drawn it.
import fs from "node:fs";
import path from "node:path";
import { parsedLines } from "../card-chat.mjs";
import { eventsFile } from "../metrics-events.mjs";
import { median } from "./month.mjs";
import { byCode, leadingCodes } from "./progress.mjs";
import { USUAL } from "./usual.mjs";

/** The latest stays a median counts, and the fewest it needs: with fewer, usual.mjs's minutes. */
const LAST = 30, LEAST = 5;

const codesIn = (x) => Array.isArray(x) ? x : typeof x === "string" ? x.split(/,\s*/) : [];

/**
 * Every finished stay, oldest end first, from the records as plain data.
 * @param {{ taken?: object[], done?: { text?: string, at?: string }[], events?: object[], rounds?: object[] }} f
 * @returns {{ code: string, stage: "building" | "review" | "checks" | "landing", mins: number, end: number, tier?: string }[]}
 */
export function staysOf({ taken = [], done = [], events = [], rounds = [] }) {
  const moves = new Map(), tiers = new Map(), out = [];
  const move = (code, at, what) => {
    const t = Date.parse(at ?? "");
    if (!code || !Number.isFinite(t)) return;
    if (!moves.has(code)) moves.set(code, []);
    moves.get(code).push({ t, what });
  };
  const stay = (code, stage, from, end) => {
    const mins = (end - from) / 60000, tier = stage === "building" ? tiers.get(code) : undefined;
    if (mins >= 1) out.push({ code, stage, mins, end, ...(tier ? { tier } : {}) });
  };
  for (const t of byCode(taken)) {
    move(t.id, t.at, "taken");
    if (t.tier) tiers.set(t.id, t.tier);
  }
  for (const l of done) for (const code of leadingCodes(l.text)) move(code, l.at, "done");
  for (const e of events) {
    if (e?.kind === "back" && !e.notice) move(e.code, e.at, "back");
    else if (e?.kind === "answered") { move(e.code, e.asked, "asked"); move(e.code, e.answered, "answered"); }
    else if (e?.kind === "pr") for (const code of codesIn(e.codes)) move(code, e.at, e.action);
  }
  // a card can wait through several rounds: the last to name its approval settled it
  const landings = new Map();
  for (const r of rounds) if (r?.kind === "round") for (const c of codesIn(r.cards)) for (const code of codesIn(c?.code)) {
    const from = Date.parse(c.queuedAt ?? ""), end = Date.parse(r.at ?? "");
    if (Number.isFinite(from) && Number.isFinite(end)) landings.set(code + " " + from, { code, from, end });
    move(code, c.queuedAt, "approved");
  }
  for (const { code, from, end } of landings.values()) stay(code, "landing", from, end);
  for (const [code, list] of moves) {
    list.sort((a, b) => a.t - b.t);
    let stage = null, since = 0, open = false, ask = null, handed = false;
    for (const { t, what } of list) {
      if (what === "opened") open = true;
      if (what === "closed" || what === "merged") open = false;
      if (what === "asked" || what === "answered") {
        // a question while it's built waits at Review for its answer, and Building goes on
        if (stage === "building") {
          if (what === "answered" && ask !== null) stay(code, "review", ask, t);
          ask = what === "asked" ? t : null;
          continue;
        }
        if (stage === "review" && handed) continue; // there since its done
      }
      // a second done line of the same work, or a take of a card already on its way, moves nothing
      if ((what === "done" || what === "taken") && stage && !(what === "done" && stage === "building")) continue;
      if (stage) stay(code, stage, since, t);
      stage = { taken: "building", back: "building", done: open ? null : "review", asked: "review", opened: "checks" }[what] ?? null;
      since = t;
      ask = null;
      handed = what === "done";
    }
  }
  return out.sort((a, b) => a.end - b.end);
}

/** Each stage's usual minutes: the median of its last 30 stays, Building also by its cards' tier (a tier with too few is
 *  left out: the card takes Building's own). */
export function estimatesOf(stays) {
  const usual = (list) => list.length < LEAST ? undefined : Math.round(median(list.slice(-LAST).map(s => s.mins)) * 10) / 10;
  const at = (stage) => stays.filter(s => s.stage === stage), builds = at("building"), tiers = {};
  for (const tier of new Set(builds.map(s => s.tier).filter(Boolean))) {
    const mins = usual(builds.filter(s => s.tier === tier));
    if (mins) tiers[tier] = mins;
  }
  return { ...Object.fromEntries(Object.entries(USUAL).map(([stage, mins]) => [stage, usual(at(stage)) ?? mins])), tiers };
}

/** The project's estimates now. `p`: its paths; `state`: its state folder. Each file is parsed once per version of it. */
export function estimatesFor(p, state, taken) {
  let files = [];
  try { files = fs.readdirSync(p.inbox).filter(f => f.endsWith(".jsonl")); } catch {}
  return estimatesOf(staysOf({
    taken, done: files.flatMap(f => parsedLines(path.join(p.inbox, f)).filter(l => l?.kind === "done")),
    events: parsedLines(eventsFile(p.data)), rounds: parsedLines(state + "/landing-rounds.jsonl"),
  }));
}
