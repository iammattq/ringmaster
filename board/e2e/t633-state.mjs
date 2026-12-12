#!/usr/bin/env node
// T633's capture state: the ideas fixture (fixture/ideas.json) with one more Active idea, Q940, read by a tree's own
// core/board/ideas.mjs: a Brainstorm whose last turn the PM answered and the designer hasn't opened (no `read`). Main's
// reads it Active and Talking, no `unread`; T633's marks it unread, so its row shows the dot. The fixture's other ideas
// stay as recorded (none unread). Invented words, no real names.
//   node e2e/t633-state.mjs <tree> <out.json>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [tree, out] = process.argv.slice(2);
if (!tree || !out) { console.error('usage: t633-state.mjs <tree> <out.json>'); process.exit(2); }
const { ideasOf } = await import(path.resolve(tree, 'core/board/ideas.mjs'));
const s = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./fixture/ideas.json', import.meta.url)), 'utf8'));
const NOW = Date.parse(s.recordedAt), ago = min => new Date(NOW - min * 60_000).toISOString();
const q = {
  id: 'Q940', at: ago(240), brainstorm: true, text: 'Should a mirror tile turn with a tap?',
  answer: { at: ago(238), text: 'A tap turning it a quarter is the quickest to learn; a drag would fight the board scrolling.' },
  thread: [
    { id: 'Q941', at: ago(60), followUp: 'Q940', text: 'What about the phone, where a tap also picks?', answer: { at: ago(20), text: 'On the phone the first tap picks the tile and the second turns it, so nothing turns by accident.' } },
  ],
};
// T633 review 1: Q940 is the idea the page opens on by itself (firstIdea: the newest of those that need you), so the
// frames show its dot as the designer loads the board: a decide of its own waits, as one often does beside a new answer
const decide = { id: 'D-Q940tap', title: 'Turn a mirror with a tap, or a drag?', q: 'A tap turns a mirror a quarter; a drag would fight the board scrolling. Which?', rec: 'A tap', options: ['A tap', 'A drag'] };
s.queue.decide = [...(s.queue.decide ?? []), decide];
const r = ideasOf({ questions: [q], queue: { decide: [decide] } }, NOW);
const idea = r.ideas.find(i => i.id === 'Q940');
console.log(`Q940 from ${tree}: ${idea.state}${idea.badge ? ` (${idea.badge})` : ''}${idea.unread ? ', unread' : ''}`);
// first in the list, as the board sorts them (those needing you, newest first): the page opens on it
s.ideas.unshift(idea);
s.questions.push(q);
Object.assign(s.itemIdea ??= {}, r.itemIdea);
fs.writeFileSync(out, JSON.stringify(s));
