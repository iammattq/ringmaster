#!/usr/bin/env node
// T632's capture state: the ideas fixture (fixture/ideas.json) with one more idea like the real case, Q730, read by a
// tree's own core/board/ideas.mjs: Q930, a Brainstorm whose one card (T545) merged after its chat (not released yet), with a
// second card (T546) still in the To do. Main's reads it Active and Talking; T632's Done by its cards, its composer kept.
// Invented words, no real names.
//   node e2e/t632-state.mjs <tree> <out.json>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [tree, out] = process.argv.slice(2);
if (!tree || !out) { console.error('usage: t632-state.mjs <tree> <out.json>'); process.exit(2); }
const { ideasOf } = await import(path.resolve(tree, 'core/board/ideas.mjs'));
const s = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./fixture/ideas.json', import.meta.url)), 'utf8'));
const NOW = Date.parse(s.recordedAt), ago = min => new Date(NOW - min * 60_000).toISOString();
const q = {
  id: 'Q930', at: ago(3000), brainstorm: true, text: 'Why and when would I use a filter on a beam?',
  answer: { at: ago(2998), text: 'A filter takes one colour out of a beam: use it when two beams cross and only one should light the pool.' },
  thread: [
    { id: 'Q931', at: ago(2990), followUp: 'Q930', text: 'Could a filter be a tile the player places?', answer: { at: ago(2988), text: 'Yes: a tile on the wire, coloured like the light it lets through.' } },
    { id: 'Q932', at: ago(2985), followUp: 'Q930', text: 'make', makeTask: 'Q930', tasks: ['T545'], answer: { at: ago(2984), text: 'Made a card: a filter tile' } },
    { id: 'Q933', at: ago(2980), followUp: 'Q930', text: 'save', makeIdea: 'Q930', ideas: ['T546'], answer: { at: ago(2979), text: 'Saved a note: filters stack' } },
  ],
};
const taken = [{ id: 'T545', at: ago(2985), text: 'A filter tile that lets one colour through', finished: { by: 'merge', at: ago(1500) } }];
const todo = [{ id: 'T546', at: ago(2980), text: 'Filters stack: two make a darker one', question: 'Q930' }];
const completed = { lines: [{ text: 'A filter tile lets one colour through (T545)', release: null }], releases: s.completed?.releases ?? [] };
const r = ideasOf({ questions: [q], todo, taken, completed }, NOW);
const idea = r.ideas.find(i => i.id === 'Q930');
console.log(`Q930 from ${tree}: ${idea.state}${idea.badge ? ` (${idea.badge})` : ''}${idea.cardsDone ? ', cardsDone' : ''}`);
s.ideas.push(idea);
s.questions.push(q);
s.todo.push(todo[0]);
Object.assign(s.cardIdea, r.cardIdea);
fs.writeFileSync(out, JSON.stringify(s));
