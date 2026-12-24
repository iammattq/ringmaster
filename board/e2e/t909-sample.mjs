// T909: two ideas for the sample board's preview, one being built and one waiting for Reviewed, written into a throwaway
// copy of board/src/sample-data.ts (t909-pc.sh sample). The branch's own sample isn't changed.
import fs from 'node:fs';
const file = process.argv[2];
let s = fs.readFileSync(file, 'utf8');
const after = (mark, add) => { if (s.split(mark).length !== 2) throw new Error(`sample-data.ts: "${mark}" isn't there once`); s = s.replace(mark, mark + '\n' + add); };
const TWO = [
  { id: 'Q40', title: 'Invoices people can read at a glance', name: 'Clearer invoices', stand: 'One total, the lines under it', study: 'invoices', built: true },
  { id: 'Q41', title: 'Let a team share one saved search', name: 'Shared searches', stand: 'A link anyone on the team can open', study: 'shared-search' }];
after('const questions = [', TWO.map(t => `    { id: '${t.id}', at: at('09:00'), brainstorm: true, text: '${t.title}', answer: { at: at('09:01'), text: 'Here is a prototype to press.' } },`).join('\n'));
after('const ideas: Idea[] = [', TWO.map(t => `    { id: '${t.id}', from: 'brainstorm', state: 'active', title: '${t.title}', name: '${t.name}', stand: '${t.stand}', at: at('13:40'), cards: [], messages: 2, events: [], track: { Talk: [{ text: 'This chat', line: '2 messages' }] },
      ${t.built ? "badge: 'Built: review it', you: true, build: { landed: 4, total: 4, cards: ['T91', 'T92', 'T93', 'T94'] }" : "badge: 'Building · 2 of 5 landed', build: { landed: 2, total: 5, cards: ['T95', 'T96', 'T97', 'T98', 'T99'] }"},
      prototype: { study: '${t.study}', title: '${t.name}: the prototype', url: '#', verdict: { how: 'proceed', at: at('10:00'), locked: 'The PM has started on it' } } },`).join('\n'));
fs.writeFileSync(file, s);
