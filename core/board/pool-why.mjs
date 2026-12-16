// T729. Only the selected project's board snapshot supplies codes and answers.
import { blockerDone, holdDrift, isCapacityHold } from "../tiers.mjs";
import { cardCode, namesCode } from "./progress.mjs";

export function poolWhy(next, open = [], { taken = [], questions = [], answers = {}, stages = {}, inbox = {} } = {}) {
  if (!next.length) return "nothing queued";
  const facts = { taken: Array.isArray(taken) ? taken : [], inbox };
  const known = new Set([...next, ...facts.taken].map(cardCode).filter(Boolean));
  const openIds = new Set(open.map(it => it.id));
  const named = new Set([...openIds, ...Object.keys(answers)]);
  for (const q of questions.flatMap(q => [q, ...(q.thread ?? [])])) {
    named.add(q.id);
    if (!q.answer && !q.done && !q.archived && !q.dismissed) openIds.add(q.id);
  }

  const designer = new Set(), cards = new Map(), releases = new Map();
  let you = 0, harness = 0, other = 0, queued = 0;
  const add = (group, label) => group.set(label, (group.get(label) ?? 0) + 1);
  for (const item of next) {
    const { hold } = item;
    if (!hold || isCapacityHold(hold)) { queued++; continue; }
    if (hold.auto?.why === "H") { harness++; continue; }
    const reason = String(hold.reason ?? "");
    const code = cardCode(item);
    // Only an open id can ask the designer for work. A stale reference
    // shouldn't fall through to an unrelated open item about the same card.
    const tokens = reason.match(/[\w-]+(?:\.[\w-]+)*/g) ?? [];
    const refs = tokens.filter(t => named.has(t) || /^(?:[DLR]-.+|Q\d+)$/.test(t));
    const ids = refs.filter(t => openIds.has(t));
    if (!refs.length) {
      const after = hold.auto?.after ? [hold.auto.after] : [...(hold.after ?? []), ...holdDrift(hold, known, code)];
      if (after.length) {
        const pending = after.filter(id => {
          if (stages[id]?.stage === "merged") return false;
          const done = blockerDone(id, facts);
          return !done || (hold.merged && done.state === "done");
        });
        if (pending.length) add(cards, pending.join(" and "));
        else other++;
        continue;
      }
      const version = reason.match(/\bv\d+\.\d+(?:\.\d+)?\b/)?.[0];
      if (version) { add(releases, version); continue; }
      if (code) for (const it of open) {
        if (namesCode(it, code) || namesCode({ title: [it.q, it.what, it.blocks].join(" ") }, code)) ids.push(it.id);
      }
    }
    if (ids.length) { you++; for (const id of ids) designer.add(id); }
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
