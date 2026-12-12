// Where a decide or look came from (T73): the designer's own card each one answers, found from the task codes the item
// already carries, never from a field the PM fills. An item's codes: its branch's leading run (feature/t50-t63-restart → T50, T63),
// its id's (D-T57, L-T60), its title's lead run ("T76: is this …") and its title's final parenthetical ("Merge: … (T57 +
// T56)"); a look `for` a decide takes that decide's too. Passing mentions in a question or a what don't count.
// Each code resolves, in order, to: its taken card (taken.json: the designer's words, date and screenshots as `ringmaster
// next take` kept them), its queued card (next.json), a board `done` line naming it in its final parenthetical, the
// first ledger line about it (its id carries the code, D-T57, or its title leads with it; a passing mention isn't one,
// and the ledger is read only when a code misses the rest); else nothing. A card no longer in taken.json (archived) still resolves from the last two.
import { readLedger } from "../ledger.mjs";
import { taskIds } from "../stats.mjs";
import { byCode, finalCodes, leadingCodes } from "./progress.mjs";

export const notTask = (id) => /^(D|F|Q)\d+$/.test(id);

/** A branch's codes: the run of codes its name starts with, after the prefix ("feature/t50-t63-restart" → [T50, T63]).
 *  A later code in the run shares the first one's letters, so a word like "e2e" ("feature/t80-e2e-fix") isn't one; a
 *  code later in the name ("feature/t90-levain-t80") never counts. */
export function branchCodes(branch) {
  const out = [];
  for (const s of String(branch ?? "").split("/").pop().split(/[_-]/)) {
    const m = /^([a-z]{1,4})(\d+[a-z]?)$/i.exec(s);
    if (!m || (out.length && m[1].toUpperCase() !== /^[A-Z]+/.exec(out[0])[0])) break;
    out.push(m[1].toUpperCase() + m[2].toLowerCase());
  }
  return out.filter(c => !notTask(c));
}

/** An item's own codes, in order: branch, id, title's lead run, title's final parenthetical. */
export function itemCodes(it) {
  const title = it.title ?? "";
  return [...new Set([...branchCodes(it.branch), ...taskIds(it.id ?? ""), ...leadingCodes(title), ...finalCodes(title)])];
}

/**
 * Each decide and look's origins, by item id (items with none are left out):
 * @param {{
 *   queue: {decide?: object[], look?: object[]},
 *   taken?: {id: string, text: string, at: string, images?: string[]}[],
 *   next?: {id?: string, text: string, at: string, images?: string[]}[],
 *   done?: string[],
 *   ledger?: {entries: {id: string, date: string, title: string, answer: string}[]}[] | (() => {entries: {id: string, date: string, title: string, answer: string}[]}[]),
 * }} f   `ledger`: its sections, or a function reading them, called only when a code misses taken, next and done
 * @returns {Record<string, import("../types").Origin[]>}
 */
export function originsOf(f) {
  const decides = new Map((f.queue?.decide ?? []).map(d => [d.id, d]));
  let ledger;
  const entries = () => (ledger ??= (typeof f.ledger === "function" ? f.ledger() : f.ledger ?? []).flatMap(s => s.entries));
  // cards by their real codes (T581): one taken under a sentence ("Sliders snap…", was T336) answers T336
  const taken = byCode(f.taken), next = byCode(f.next);
  const resolve = (code) => {
    const card = taken.find(t => t.id === code) ?? next.find(t => t.id === code);
    if (card) return { code, text: card.text, at: card.at, ...(card.images?.length ? { images: card.images } : {}), from: "card" };
    const done = (f.done ?? []).find(l => finalCodes(l).includes(code));
    if (done) return { code, text: done, from: "done" };
    const line = entries().find(e => taskIds(e.id).includes(code) || leadingCodes(e.title).includes(code));
    if (line) return { code, text: line.title, at: line.date, from: "ledger" };
    return null;
  };
  const out = {};
  for (const it of [...(f.queue?.decide ?? []), ...(f.queue?.look ?? [])]) {
    const paired = it.for ? decides.get(it.for) : undefined;
    const codes = [...new Set([...itemCodes(it), ...(paired ? itemCodes(paired) : [])])];
    const found = codes.map(resolve).filter(Boolean);
    if (found.length) out[it.id] = found;
  }
  return out;
}

/** Origins for a project: `p` from projectPaths, its queue, next, taken and board as read. */
export function originsFor(p, { queue, next, taken, work }) {
  return originsOf({ queue, next, taken, done: work.done ?? [], ledger: () => readLedger(p.ledger) });
}
