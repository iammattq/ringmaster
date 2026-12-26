// The board's card numbers, given once and never reused (the counters only go up), in board-ids.json:
//   T  every To do and Queued line (todo.json, next.json), kept in the line's own `id`, so it stays as the line moves
//      between the two, and given to a Queued line that never was a to-do (one the PM added) when the server first sees it
//   Q  Queued lines by their text (next.json's, then people's own `next` in team-status.json), as another project's /queue
//      panel numbers them, so the two agree while both run; shared with the designer's questions (questions.mjs), so a
//      Queued line never gets a number a question has (T214)
//   F  the done lines, by their text, oldest first (as the panel does)
// A T number two lines share (two writers numbering in the same moment) stays with the first; the other gets a new one.
import path from "node:path";
import { QueueBusy, readJson, withQueueLock, writeJson } from "../queue-lib.mjs";
import { readDropped } from "../previews.mjs";
import { readBoard } from "./normalize.mjs";

const fresh = () => ({ last: { T: 0, Q: 0, F: 0 }, queued: {}, done: {} });

/**
 * Numbers every card without one; writes only the files that changed. Returns { ids, todo, next }, the lists as numbered.
 * With `write: false` (the read-only board) nothing is written: the numbers are worked out for this look only. New
 * numbers are worked out again and written under the queue's lock (T896); while another holds it too long they are this
 * look's only too, and the next one writes them.
 */
export function numberAll(p, { write = true } = {}) {
  const look = number(p, false);
  if (!write || !look.changed) return look;
  try { return withQueueLock(path.dirname(p.next), () => number(p, true)); }
  // (read again: a question asked next writes these counters, and those from before the wait may be seconds old)
  catch (e) { if (e instanceof QueueBusy) return number(p, false); throw e; }
}

function number(p, write) {
  const ids = { ...fresh(), ...readJson(p.ids, {}) };
  ids.last = { ...fresh().last, ...ids.last };
  let changed = false;
  // a number in use counts, even one written by hand: the counter never hands it out again
  const seen = (list) => { for (const x of list) { const m = /^T(\d+)$/.exec(x.id ?? ""); if (m) ids.last.T = Math.max(ids.last.T, Number(m[1])); } };
  const lists = [[p.todo, readJson(p.todo, [])], [p.next, readJson(p.next, [])]];
  for (const [, l] of lists) if (Array.isArray(l)) seen(l);
  // the questions share the Q counter (T49) and live in an untracked file: a board-ids.json put back to an older copy
  // (git) would hand out their numbers again, and two questions with one id can't be told apart (T214)
  const qs = readJson(p.questions, []);
  if (Array.isArray(qs)) for (const q of qs) { const m = /^Q(\d+)$/.exec(q?.id ?? ""); if (m) ids.last.Q = Math.max(ids.last.Q, Number(m[1])); }
  // a dropped idea's numbers are in no list any more, only in its Drop's one line (T1028): never another's
  for (const d of readDropped(path.dirname(p.next))) for (const id of [d.id, ...d.also, ...d.cards]) { const m = /^([QT])(\d+)$/.exec(id); if (m) ids.last[m[1]] = Math.max(ids.last[m[1]], Number(m[2])); }
  const taken = new Set();
  const out = [];
  for (const [file, l] of lists) {
    if (!Array.isArray(l)) { out.push([]); continue; }
    const dup = (x) => { if (!x.id) return true; if (taken.has(x.id)) return true; taken.add(x.id); return false; };
    const needs = l.map(dup);
    if (!needs.some(Boolean)) { out.push(l); continue; }
    const numbered = l.map((x, i) => (needs[i] ? { ...x, id: `T${++ids.last.T}` } : x));
    if (write) writeJson(file, numbered);
    out.push(numbered);
    changed = true;
  }
  const work = readBoard(p.board);
  const queued = [...(Array.isArray(out[1]) ? out[1].map(x => x.text) : []), ...(work.people ?? []).flatMap(person => person.next ?? [])];
  for (const t of queued) if (!ids.queued[t]) { ids.queued[t] = `Q${++ids.last.Q}`; changed = true; }
  for (const t of [...(work.done ?? [])].reverse()) if (!ids.done[t]) { ids.done[t] = `F${++ids.last.F}`; changed = true; }
  if (changed && write) writeJson(p.ids, ids);
  return { ids, todo: out[0], next: out[1], changed };
}
