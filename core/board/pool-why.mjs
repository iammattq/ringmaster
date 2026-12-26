// T729. Only the selected project's board snapshot supplies codes and answers.
import { blockerDone, holdDrift, isCapacityHold } from "../tiers.mjs";
import { cardCode, namesCode } from "./progress.mjs";
import { ruleHold } from "./status-line.mjs";

/**
 * Sorts the held cards of `next` by what each waits for (T729; T1051: the Flow map's Queued says it on each card):
 * returns waitOf(item), { on, ids?, cards?, version? }. `on`: "ready" (no hold, or one for want of a free member),
 * "harness" (the harness line), "you" (`ids`, the open items it waits for), "cards" (`cards`, those not done yet),
 * "version", or "other". `cardsOf` and `versionOf` read those two from a hold whatever else it names; `landed(id)`: that
 * card's work is on main, or it is closed; `reasked(item)`: an ask the hold cites was asked again, as its id and a number.
 */
function sorter(next, open, { taken = [], questions = [], answers = {}, stages = {}, inbox = {} } = {}) {
  const facts = { taken: Array.isArray(taken) ? taken : [], inbox };
  const known = new Set([...next, ...facts.taken].map(cardCode).filter(Boolean));
  const openIds = new Set(open.map(it => it.id));
  const named = new Set([...openIds, ...Object.keys(answers)]);
  for (const q of questions.flatMap(q => [q, ...(q.thread ?? [])])) {
    named.add(q.id);
    if (!q.answer && !q.done && !q.archived && !q.dismissed) openIds.add(q.id);
  }
  const blockers = new Map(); // each one's done, read once however many cards wait for it
  const doneOf = id => { if (!blockers.has(id)) blockers.set(id, blockerDone(id, facts)); return blockers.get(id); };
  const cardsOf = item => {
    const { hold } = item, all = hold.auto?.after ? [hold.auto.after] : [...(hold.after ?? []), ...holdDrift(hold, known, cardCode(item))];
    return { all, pending: all.filter(id => {
      if (stages[id]?.stage === "merged") return false;
      const done = doneOf(id);
      return !done || (hold.merged && done.state === "done");
    }) };
  };
  const versionOf = item => String(item.hold.reason ?? "").match(/\bv\d+\.\d+(?:\.\d+)?\b/)?.[0];
  const landed = id => {
    const done = stages[id]?.stage === "merged" || doneOf(id);
    // done, and no longer among the taken: it landed long ago
    return !!done && (done.state !== "done" || !facts.taken.some(t => t.id === id));
  };
  const refsOf = item => {
    const tokens = String(item.hold.reason ?? "").match(/[\w-]+(?:\.[\w-]+)*/g) ?? [];
    return tokens.filter(t => named.has(t) || /^(?:[DLR]-.+|Q\d+)$/.test(t));
  };
  // never from an id that ends in a digit: L-T1020 is another card's, not L-T102 asked again
  const reasked = item => refsOf(item).some(t => /^[DLR]-.*\D$/.test(t) && [...openIds].some(id => id.startsWith(t) && /^\d+$/.test(id.slice(t.length))));
  const waitOf = item => {
    const { hold } = item;
    if (!hold || isCapacityHold(hold)) return { on: "ready" };
    if (hold.auto?.why === "H") return { on: "harness" };
    const code = cardCode(item);
    // Only an open id can ask the designer for work. A stale reference
    // shouldn't fall through to an unrelated open item about the same card.
    const refs = refsOf(item);
    const ids = refs.filter(t => openIds.has(t));
    if (!refs.length) {
      const { all, pending } = cardsOf(item);
      if (all.length) return pending.length ? { on: "cards", cards: pending } : { on: "other" };
      const version = versionOf(item);
      if (version) return { on: "version", version };
      if (code) for (const it of open) {
        if (namesCode(it, code) || namesCode({ title: [it.q, it.what, it.blocks].join(" ") }, code)) ids.push(it.id);
      }
    }
    return ids.length ? { on: "you", ids } : { on: "other" };
  };
  return { waitOf, cardsOf, versionOf, landed, reasked };
}

/**
 * What the Flow map's Queued shows of each card of `next` (T1051), by its id: `title`, its brief's (`titles`, by code), if
 * it has one, and `wait`: { on } "next" (the first that can start), "ready", "you", "cards" (`cards`), "version"
 * (`version`), "place" (the harness line is full) or "other". The hold's own words stay out of it.
 */
export function queueCards(next, open = [], facts = {}, titles = {}) {
  const { waitOf, cardsOf, versionOf, landed, reasked } = sorter(next, open, facts), out = {};
  let first = true;
  const say = item => {
    const { hold } = item, rule = ruleHold(hold);
    // it can start stacked on the card it shares files with (T1038)
    if (hold?.auto?.base) return { on: "ready" };
    const wait = waitOf(item);
    if (wait.on === "ready" || wait.on === "cards" || wait.on === "version") return wait;
    if (wait.on === "harness" && rule && !rule.on) return { on: "place" }; // full; its other holds name a card
    if (wait.on === "you" || reasked(item)) return { on: "you" };
    // a hold that also names an answered item, or whose cards are all done
    const { all, pending } = cardsOf(item), version = versionOf(item);
    if (pending.length) return { on: "cards", cards: pending };
    if (version) return { on: "version", version };
    // done but not landed: a safety question is open, one must land first (T1038: any one of them), or the PM has yet to lift it
    const cards = (rule?.on ?? all).filter(id => !landed(id)).slice(0, hold.auto?.lands ? 1 : undefined);
    return cards.length ? { on: "cards", cards } : { on: "other" };
  };
  for (const item of next) {
    let wait = say(item);
    if (wait.on === "ready" && first) { wait = { on: "next" }; first = false; }
    const title = titles[cardCode(item)];
    if (item.id) out[item.id] = { ...(title ? { title } : {}), wait };
  }
  return out;
}

export function poolWhy(next, open = [], facts = {}) {
  if (!next.length) return "nothing queued";
  const { waitOf } = sorter(next, open, facts);
  const designer = new Set(), cards = new Map(), releases = new Map();
  let you = 0, harness = 0, other = 0, queued = 0;
  const add = (group, label) => group.set(label, (group.get(label) ?? 0) + 1);
  for (const item of next) {
    const wait = waitOf(item);
    if (wait.on === "ready") queued++;
    else if (wait.on === "harness") harness++;
    else if (wait.on === "cards") add(cards, wait.cards.join(" and "));
    else if (wait.on === "version") add(releases, wait.version);
    else if (wait.on === "you") { you++; for (const id of wait.ids) designer.add(id); }
    else other++;
  }
  const waits = [];
  if (you) {
    const ids = [...designer].slice(0, 4).join(", ") + (designer.size > 4 ? " +" + (designer.size - 4) : "");
    waits.push([you, "you (" + ids + ")"]);
  }
  for (const [target, n] of [...cards, ...releases]) waits.push([n, target]);
  if (harness) waits.push([harness, "the harness line"]);
  const words = waits.map(([n, target], i) =>
    n + (i ? "" : n === 1 ? " card waits" : " cards wait") + " on " + target);
  if (other) words.push(other + (other === 1 ? " card held for another reason" : " cards held for other reasons"));
  if (queued) words.push(queued + " queued, ready to start");
  return words.join(", ");
}
