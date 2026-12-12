#!/usr/bin/env node
// T639's capture state: the ideas fixture (fixture/ideas.json) with two questions the designer asked in Ask, read by a
// tree's own core/board/ideas.mjs. Q950, asked and answered since questions became features (`questionsFrom`: the
// day before the fixture's recording, standing in for QUESTIONS_FROM), and Q930, answered before. Main's ideasOf makes
// neither an idea (a plain question has no place on Features); T639's has Q950 Active (Talking, unread) and Q930 in Done.
// Invented words, no real names.
//   node e2e/t639-state.mjs <tree> <out.json>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [tree, out] = process.argv.slice(2);
if (!tree || !out) { console.error('usage: t639-state.mjs <tree> <out.json>'); process.exit(2); }
const { ideasOf } = await import(path.resolve(tree, 'core/board/ideas.mjs'));
const s = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./fixture/ideas.json', import.meta.url)), 'utf8'));
const NOW = Date.parse(s.recordedAt), ago = min => new Date(NOW - min * 60_000).toISOString();
const q950 = {
  id: 'Q950', at: ago(30), text: 'I thought the mirror fixes were going in 0.52 and the speed work in 0.51, yet both went out in 0.51. What happened?',
  answer: { at: ago(28), text: 'The split was planned card by card, but a release is cut from a commit.\n\n**What happened**\n- The mirror fixes merged before the speed work, so the commit tagged 0.51 already held them.\n- Nothing moved them to 0.52 once they had merged.\n\n**Next time**\nHold a card back from the merge queue until the release before it is cut.' },
};
const q930 = {
  id: 'Q930', at: ago(3 * 1440), text: 'Why does the board take a while to show a new card?',
  answer: { at: ago(3 * 1440 - 2), text: 'The board reads the files every few seconds, so a new card shows on its next read.' },
  read: ago(3 * 1440 - 1),
};
const r = ideasOf({ questions: [q950, q930], questionsFrom: ago(2 * 1440) }, NOW);
for (const id of ['Q950', 'Q930']) {
  const i = r.ideas.find(x => x.id === id);
  console.log(`${id} from ${tree}: ${i ? `${i.state}${i.badge ? ` (${i.badge})` : ''}${i.unread ? ', unread' : ''}` : 'no idea'}`);
}
// as the board sorts them: Active first (newest first), Done last
const rank = { active: 0, parked: 1, done: 2 };
s.ideas = [...s.ideas, ...r.ideas].sort((x, y) => rank[x.state] - rank[y.state] || (x.state === 'active' ? (y.you ? 1 : 0) - (x.you ? 1 : 0) : 0) || String(y.at ?? '').localeCompare(String(x.at ?? '')));
s.questions.push(q950, q930);
fs.writeFileSync(out, JSON.stringify(s));
