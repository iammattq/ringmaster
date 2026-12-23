// T874's phone preview: the sample build (pnpm build:sample), where a send is applied in the page and reaches no board.
// The sample has no server, so in a scratch copy of the tree (t874-pc.sh preview) this stands in for it:
//   prepare <tree>          one sent item of each kind on the board, and a send gets its rule's words, as T873's server gives them
//   finish <tree> <built>   the fixture's documents answer /api/knowledge-docs in the built page
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseDoc, passageText } from '../../core/knowledge-docs.mjs';

const [, , step, tree, built] = process.argv, DOC = 'light-and-mirrors';
const documents = fs.readdirSync(`${tree}/board/e2e/fixture/knowledge`).sort().map(f => parseDoc(fs.readFileSync(`${tree}/board/e2e/fixture/knowledge/${f}`, 'utf8'), f.slice(0, -3)));
const change = (file, from, to) => { const s = fs.readFileSync(file, 'utf8'); assert.equal(s.split(from).length, 2, `${file} holds ${from} once`); fs.writeFileSync(file, s.replace(from, () => to)); };
if (step === 'prepare') {
  const file = `${tree}/board/e2e/fixture/state.json`, s = JSON.parse(fs.readFileSync(file, 'utf8')), doc = documents.find(d => d.slug === DOC);
  const ago = min => new Date(Date.parse(s.recordedAt) - min * 60000).toISOString();
  const from = (rule, text) => ({ text: `${text}\n\n${passageText({ doc: DOC, rule, subject: doc.subject, words: doc.rules.find(r => r.name === rule).text, link: `/?project=${s.project.name}&tab=knowledge&doc=${DOC}&rule=${rule}` })}`, passage: { doc: DOC, rule } });
  s.next.push({ id: 'T8001', at: ago(30), ...from('fixed-mirrors', 'Draw the bolt bigger, it is easy to miss on a small screen') });
  s.questions = [...(s.questions ?? []),
    { id: 'Q8002', at: ago(25), ...from('no-stacking', 'What happens to the beam while a mirror is being dragged?'), answer: { at: ago(24), text: 'It is worked out as if the mirror had been lifted off the level.' } },
    { id: 'Q8003', at: ago(20), ...from('lamps-block', 'Lamps you can walk past'), brainstorm: true, answer: { at: ago(19), text: 'What would walking past one change?' } }];
  s.ideas = [{ id: 'Q8003', title: 'Lamps you can walk past', state: 'active', from: 'brainstorm', at: ago(19), badge: 'Talking', cards: [], messages: 2, track: {}, events: [] }, ...(s.ideas ?? [])];
  fs.writeFileSync(file, JSON.stringify(s, null, 2));
  change(`${tree}/board/src/apply.mjs`, '{ passage: a.passage }', '{ passage: { ...a.passage, ...globalThis.rmRule?.(a.passage) } }');
} else {
  const js = `(() => { const documents = ${JSON.stringify(documents).replaceAll('<', '\\u003c')}, real = window.fetch.bind(window);
    window.rmRule = p => { const d = documents.find(d => d.slug === p.doc); return { subject: d.subject, words: d.rules.find(r => r.name === p.rule).text }; };
    window.fetch = (u, o) => (String(u?.url ?? u).includes('/api/knowledge-docs') ? Promise.resolve(new Response(JSON.stringify({ ok: true, documents }), { headers: { 'content-type': 'application/json' } })) : real(u, o)); })();`;
  change(`${built}/index.html`, '<head>', `<head><script>${js}</script>`);
}
