// T933's preview: the sample board (pnpm build:sample), which has no idea with a look up, so one is added to a throwaway
// copy of the tree. The branch's own sample isn't changed. A press there is applied in the page and reaches no board.
//   prepare <tree>          the idea Q40, its chat with an older answer's options, and its look with options of its own
//   press <dist-sample>     the amber line's Open, an option, then the card's Proceed, at 390 and 1440
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [, , step, where] = process.argv, LOOK = 'L-T91';
if (step === 'prepare') {
  const file = `${where}/board/src/sample-data.ts`, title = 'Invoices people can read at a glance', url = 'https://example.com/invoices/';
  let s = fs.readFileSync(file, 'utf8');
  const after = (mark, add) => { if (s.split(mark).length !== 2) throw new Error(`sample-data.ts: "${mark}" isn't there once`); s = s.replace(mark, () => mark + '\n' + add); };
  const options = list => `\n\nOptions:\n${list.map((o, i) => `${'abc'[i]}. ${o}`).join('\n')}`;
  const turn = (id, from, text, answer, more) => `{ id: '${id}', at: at('${from}'), brainstorm: true, text: ${JSON.stringify(text)}, answer: { at: at('${from}'), text: ${JSON.stringify(answer)} }${more} }`;
  after('const questions = [', `    ${turn('Q40', '09:00', title, `A total can sit first or last.${options(['Total first', 'Total last'])}`, `, thread: [${turn('Q43', '09:10', 'First, then?', `The prototype has both.${options(['Show it with ten lines', 'Show it on a phone'])}`, ", followUp: 'Q40'")}]`)},`);
  after('const ideas: Idea[] = [', `    { id: 'Q40', from: 'brainstorm', state: 'active', title: '${title}', name: 'Clearer invoices', stand: 'One total, the lines under it', at: at('13:40'), cards: [], messages: 4, badge: 'Look at it', you: true, track: { Talk: [{ text: 'This chat', line: '4 messages' }] },
      events: [{ at: at('13:40'), text: 'Look asked: Clearer invoices', open: { kind: 'look', id: '${LOOK}' }, you: true }], prototype: { study: 'invoices', title: 'Clearer invoices', url: '${url}', look: '${LOOK}' } },`);
  fs.writeFileSync(file, s);
  const recorded = `${where}/board/e2e/fixture/state.json`, state = JSON.parse(fs.readFileSync(recorded, 'utf8')), OPTIONS = ['Put the total first', 'Put the total last', 'Keep today’s invoice'];
  state.queue.look.unshift({ id: LOOK, title: 'Clearer invoices', what: 'The same invoice, **two ways**.', link: url, study: true, asked: state.recordedAt, options: OPTIONS, rec: OPTIONS[0] });
  fs.writeFileSync(recorded, JSON.stringify(state, null, 2));
} else {
  const { chromium } = await import('playwright-core');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
  const server = http.createServer((q, r) => { const f = path.join(where, new URL(q.url, 'http://x').pathname.replace(/\/$/, '/index.html')); fs.readFile(f, (e, b) => { r.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream' }); r.end(b); }); }).listen(0);
  await new Promise(r => server.once('listening', r));
  const browser = await chromium.launch({ executablePath: [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p)) });
  try {
    await Promise.all([390, 1440].map(async width => {
      const phone = width < 500, ctx = await browser.newContext({ viewport: { width, height: 860 }, colorScheme: 'dark', isMobile: phone, hasTouch: phone }), p = await ctx.newPage(), press = l => (phone ? l.tap() : l.click());
      p.setDefaultTimeout(10000);
      p.on('pageerror', e => { console.error('page error', width, e.message); process.exitCode = 1; });
      await p.goto(`http://localhost:${server.address().port}/?mode=dark&tab=idea&idea=Q40`, { waitUntil: 'load' });
      await press(p.locator('.chat-event[data-you] button'));
      const dialog = p.locator('[role=dialog]:has([data-dialog-actions])');
      await dialog.waitFor(); await p.waitForTimeout(500);
      await press(dialog.locator('[data-option-row="b"] button'));
      await dialog.waitFor({ state: 'detached' }); await p.waitForTimeout(500);
      assert.equal(await p.locator('[data-refine] textarea').inputValue(), 'Put the total last');
      await press(p.locator('[data-verdict="proceed"]'));
      await p.locator('[data-verdict-given="proceed"]', { hasText: 'Put the total last' }).waitFor();
      console.log(`ok   sample ${width}: the amber line's Open, b, then Proceed: the card says Proceed, "Put the total last"`);
      await ctx.close();
    }));
  } finally { await browser.close(); server.close(); }
}
