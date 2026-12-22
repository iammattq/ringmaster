// T790. Only the project chosen by the board server supplies paths. Project
// these shared, cached records without exposing replies, branches or test logs.
import { CARD_ID, parsedLines } from "../card-chat.mjs";
import { BACK_WHY, eventsFile } from "../metrics-events.mjs";
import { projectPaths, stateFor } from "../paths.mjs";
import { readJson } from "../queue-lib.mjs";
import { codesOf } from "../suite.mjs";

const time = x => typeof x === "string" && Number.isFinite(Date.parse(x)) ? x : null;
const list = x => Array.isArray(x) ? x : [];
const codes = x => typeof x === "string" ? x.split(/,\s*/).filter(id => CARD_ID.test(id)) : [];
const label = x => typeof x === "string" ? x.slice(0, 64) : null;

export function readFlow(root, ids = []) {
  const p = projectPaths(root), state = stateFor(p.name);
  const aliases = new Map();
  for (const row of list(readJson(p.data + "/taken.json", []))) {
    if (CARD_ID.test(row?.id) && CARD_ID.test(row.was)) aliases.set(row.was.toUpperCase(), row.id);
  }
  const current = code => typeof code === "string" ? aliases.get(code.toUpperCase()) ?? code : null;
  const wanted = new Set(ids.map(current));
  const include = code => CARD_ID.test(code) && (!wanted.size || wanted.has(code));
  const cards = Object.create(null);
  const card = code => cards[code] ??= { backs: [], queue: [], rounds: [] };
  for (const e of parsedLines(eventsFile(p.data))) {
    const code = current(e?.code);
    if (!time(e?.at) || !include(code)) continue;
    const { at } = e;
    if (e.kind === "back") {
      card(code).backs.push({ at, why: BACK_WHY.includes(e.why) ? e.why : null, notice: e.notice === "rebase" ? "rebase" : null });
    } else if (e.kind === "queue-state" && ["blocked", "free", "startable", "gone"].includes(e.state)) {
      card(code).queue.push({ at, state: e.state });
    } else if (e.kind === "started") {
      card(code).queue.push({ at, state: "taken" });
    }
  }
  let last = null;
  for (const r of parsedLines(state + "/landing-rounds.jsonl")) {
    if (r?.kind !== "round" || !time(r.at) || !label(r.outcome)) continue;
    // The round can land some cards while sending a conflicting one back.
    const entries = new Map();
    for (const c of list(r.cards)) for (const id of codes(c?.code)) entries.set(current(id), time(c.queuedAt));
    const culprits = new Set(list(r.culprits).flatMap(codes).map(current));
    for (const id of culprits) if (!entries.has(id)) entries.set(id, null);
    last = { at: r.at, outcome: label(r.outcome) };
    const runs = list(r.runs).filter(x => Number.isFinite(x?.secs)).map(x => ({
      step: label(x.step), secs: x.secs, verdict: label(x.verdict),
    }));
    for (const [id, queuedAt] of entries) if (include(id)) {
      card(id).rounds.push({ ...last, queuedAt, started: time(r.started), roundAt: time(r.roundAt), runs, culprit: culprits.has(id) });
    }
  }
  // A live wait has no round record yet.
  for (const h of list(readJson(state + "/held-merges.json", []))) {
    if (!time(h?.at) || (h.codes != null && !Array.isArray(h.codes))) continue;
    for (const code of codesOf(h)) {
      const id = current(code);
      if (include(id)) card(id).queuedAt = h.at;
    }
  }
  return { cards, last };
}
