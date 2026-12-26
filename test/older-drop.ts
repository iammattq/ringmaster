// What a Drop left in the data folder before T1028, when it hid an idea and deleted nothing. Those ideas stay as they are, so their
// Pick up, Change and refusals are still tested; nothing writes one any more, so the tests do.
import fs from "node:fs";
import path from "node:path";
import { giveVerdict } from "../core/board/idea-extras.mjs";
import { readState, studiesOf } from "../core/board/state.mjs";
import { featureOf, record } from "../core/ledger.mjs";
import { projectPaths } from "../core/paths.mjs";
import { archiveStudy, readArchived, readOutcomes, studyDecided } from "../core/previews.mjs";

type Any = any;
const have = (f: string, none: Any) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return none; } };
const put = (f: string, v: unknown) => fs.writeFileSync(f, JSON.stringify(v, null, 2) + "\n");
const files = (root: string) => { const p = projectPaths(root) as Any; return { p, marks: path.join(p.data, "ideas.json") }; };
/** The queued ones of `cards`, out of Queued and onto the mark after its own. */
const shelve = (p: Any, was: Any, cards: string[]) => {
  const next: Any[] = have(p.next, []), gone = next.filter(t => cards.includes(t.id));
  if (gone.length) put(p.next, next.filter(t => !gone.includes(t)));
  return { gone, order: next.map(t => t.id), cards: [...(was.cards ?? []).filter((c: Any) => !gone.some(x => x.id === c.id)), ...gone] };
};

/** Idea `id` dropped from its row, "" as the action answered. */
export function olderDrop(root: string, id: string, reason = "") {
  const { p, marks } = files(root), all = have(marks, {}), idea = (readState(root, { readOnly: true }) as Any).ideas.find((i: Any) => i.id === id);
  const { pickedUp: _p, parked: _k, dropped: _d, done: _e, verdict: _v, ...rest } = all[id] ?? {}, { cards } = shelve(p, all[id] ?? {}, id.startsWith("T") ? [] : idea?.cards ?? []);
  put(marks, { ...all, [id]: { ...rest, dropped: { at: new Date().toISOString(), ...(reason ? { reason } : {}) }, ...(cards.length ? { cards } : {}) } });
  return "";
}

/** Drop as the verdict on idea `id`'s open look: of the one study when the idea has more on it, else of the idea. */
export function olderDropVerdict(root: string, id: string, words = "") {
  const { p, marks } = files(root), all = have(marks, {}), was = all[id] ?? {}, at = new Date().toISOString();
  const it = (readState(root, { readOnly: true }) as Any).ideas.find((i: Any) => i.id === id), { study, title, url, alone, look: lid } = it.prototype;
  const q = have(p.queue, {}), look = q.look.find((l: Any) => l.id === lid), decide = (q.decide ?? []).find((d: Any) => d.id === look.for);
  const outcome = (readOutcomes(p.data) as Any)[study], archived = (readArchived(p.data) as Any)[study], card = (Object.values(studiesOf(p)).flat() as Any[]).find(s => s.name === study)?.card;
  const line = `Drop${words ? `: ${words}` : ""}`;
  record({ id: lid, date: at.slice(0, 10), title: look.title, answer: line } as Any, look.feature ?? featureOf(card ? [card] : [], p.ledger, "Studies"), undefined, p.ledger);
  if (!outcome?.decided) { archiveStudy(p.data, study, true, { at }); studyDecided(p.data, study, "drop", words, { at }); }
  const now = (readOutcomes(p.data) as Any)[study], left = [now?.rounds, now?.decided?.how, now?.decided?.at, (readArchived(p.data) as Any)[study]].join("|");
  const { gone, order, cards } = shelve(p, was, alone ?? it.cards);
  const v = { how: "drop", at, ...(alone ? { alone: true } : {}), study, left, title, url, ...(words ? { words } : {}), look, ...(decide ? { decide } : {}), cards: it.cards, ...(gone.length ? { moved: gone, order } : {}), ...(outcome ? { outcome } : {}), ...(archived ? { archived } : {}), line };
  put(marks, { ...all, [id]: giveVerdict(was, v as Any, cards as Any) });
  put(p.queue, { ...q, look: q.look.filter((l: Any) => l !== look), decide: (q.decide ?? []).filter((d: Any) => d !== decide) });
  return "";
}
