// The approvals still open that no key signed (T803): what the cut-over would refuse. The page at /keys lists them for one
// confirming touch, and `ringmaster press-check --open` counts them for every project before a cut-over is set. Three kinds
// can still be acted on: an answer whose question is on the queue, a rule's new words waiting for their card to land, and
// the worker the designer picked for a card not finished yet. A question already cleared has been acted on; what reads one later (a safety finding) asks it again.
import { createHash } from "node:crypto";
import path from "node:path";
import { projectPaths, stateFor } from "../paths.mjs";
import { readJson } from "../queue-lib.mjs";
import { bellLines } from "../pm-config.mjs";
import { approvedChanges } from "../knowledge-docs.mjs";
import { cardCode } from "../ledger.mjs";
import { cardHash, newestOn, onlyMainMerged, pressRows, samePick, signedPress, taskFrom } from "../press-sign.mjs";
import { isHeld } from "./feedback.mjs";
import { touchLines } from "./press-touch.mjs";

const list = (f) => { const v = readJson(f, []); return Array.isArray(v) ? v : []; };
const flat = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/** The card a decide's id names ("D-T780worker"), on the queue, open in progress or in To do; an id that is its own code
 *  ("D42") names none. */
export const decideCard = (id, { next, taken, todo }) => {
  const code = cardCode(id);
  const open = (Array.isArray(taken) ? taken : []).filter(c => !c?.closed && !c?.finished);
  return code && code !== String(id).toUpperCase() ? [...next, ...open, ...todo].find(c => c?.id === code) ?? null : null;
};

/**
 * Each open approval without a good signature: { key, id, title, words, why, pressed, q?, branch?, commands?, line }. `line`
 * is what a touch signs, `key` its digest, so a list the page showed can't stand for another; all of what it lets through is
 * shown, never cut. `pressed`: the record has the designer's unsigned press for this very line, so the page ticks it.
 * With no keys registered every one is unsigned: the count before a cut-over.
 */
export function openApprovals(root, keys) {
  const p = projectPaths(root), home = { project: p.project, data: p.data, state: stateFor(p.name) };
  const q = readJson(p.queue, {}) ?? {}, answers = readJson(p.answers, {}) ?? {}, cards = { next: list(p.next), taken: list(p.taken), todo: list(p.todo) };
  const out = [];
  let bells = null, rows = null;
  const answered = (id) => (bells ??= bellLines(p.bell)).findLast(b => b?.kind === "answer" && b.id === id && (b.project == null || b.project === path.resolve(root)));
  // the press kept what it approved; a question cleared since is known here by its card or its rule instead
  const same = (kept, line) => Object.entries(line).every(([k, v]) => k === "pick" ? samePick(kept?.pick, v) : k === "question" && !v || flat(kept?.[k]) === flat(v));
  const took = (line) => {
    rows ??= pressRows(p.data);
    const row = line.task ? rows.findLast(r => r.kind === "task" && r.status === "received" && r.lines?.some?.(l => same(l, line))) : newestOn(rows, line.id);
    return !!row?.lines?.some?.(l => same(l, line));
  };
  const add = (id, title, line, want, more = {}) => {
    const r = signedPress(home, want, keys);
    if (r.ok) return;
    const branch = line.branch ? { branch: `${line.branch}${line.head ? ` at ${line.head.slice(0, 10)}` : ""}` } : {};
    out.push({ key: createHash("sha256").update(JSON.stringify(line)).digest("hex").slice(0, 32), id, title: flat(title), words: line.task ? `Worker: ${named(line.pick)}` : flat(line.words), why: r.why, pressed: took(line), ...more, ...branch, line });
  };
  const given = Object.entries(answers).map(([id, words]) => ({ id, words: String(words ?? "").trim() })).filter(x => x.words && !isHeld(root, q, x.id));
  for (const line of touchLines(root, q, given, id => decideCard(id, cards))) {
    const item = ["decide", "look", "run"].flatMap(k => q[k] ?? []).find(x => x?.id === line.id);
    const merges = line.branch ? { branch: line.branch, ...(line.head ? { head: line.head, carries: (from, to) => onlyMainMerged(root, from, to) } : {}) } : {};
    add(line.id, item.title ?? item.q ?? item.what, line, { id: line.id, words: line.words, item, ...(line.card ? { card: decideCard(line.id, cards) } : {}), ...(line.rule ? { rule: line.rule } : {}), ...merges },
      { ...(item.title && (item.q || item.what) ? { q: String(item.q ?? item.what) } : {}), ...(item.commands?.length ? { commands: item.commands.map(String) } : {}) });
  }
  for (const c of approvedChanges(p)) {
    if ([].concat(q.decide ?? []).some(d => d?.id === c.decision)) continue;
    add(c.decision, `New words for the rule ${c.id} in ${c.doc}: ${c.wording}`, { id: c.decision, words: c.answer, question: "", rule: c.words }, { id: c.decision, words: c.answer, rule: c.words });
  }
  for (const card of [...cards.next, ...cards.taken]) {
    if (!card?.id || card.closed || card.finished) continue;
    const title = `${card.id} ${card.text ?? ""}`;
    if (card.pickDecide) {
      if (out.some(x => x.id === card.pickDecide)) continue;
      const words = flat(answered(card.pickDecide)?.text);
      if (words) add(card.pickDecide, title, { id: card.pickDecide, words, question: "", card: cardHash(card) }, { id: card.pickDecide, words, card });
    } else if (card.agentBy === "designer" || card.modelBy === "designer") {
      const text = card.question ? taskFrom(card.question) : card.text, pick = Object.fromEntries(["agent", "model", "effort"].filter(k => card[k]).map(k => [k, card[k]]));
      add(card.id, title, { task: true, words: text, pick }, { task: { id: card.id, text, pick } });
    }
  }
  return out;
}
const named = (pick) => [pick.agent, pick.model, pick.effort].filter(Boolean).join(", ");

/** The list as the page gets it: what is signed stays here. */
export const openShown = (root, keys) => openApprovals(root, keys).map(({ line, ...x }) => x);
/** What confirming the listed `items` (keys) signs: { lines, changed }, changed when one is no longer on the list. */
export function confirmLines(root, keys, items) {
  const want = new Set((Array.isArray(items) ? items : []).map(String)), found = openApprovals(root, keys).filter(x => want.has(x.key));
  // two cards made from one thread with one worker are one line: signed once, it holds for both
  const lines = [...new Map(found.map(x => [x.key, x.line])).values()];
  return { lines, changed: lines.length !== want.size };
}
