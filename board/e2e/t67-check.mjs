#!/usr/bin/env node
// T67's checks: one left edge inside each column (D-T67margin: the designer moved the empty lines, not the heads).
// In every column (Ideas, Questions, Queued, In progress), the head's glyph, the empty line's text ("No ideas yet…") and
// the first card's text start at one x, within 1px: the column's padding plus a card's 1.5rem. Your work's cards stay
// where they were (12px further left), reported as a NOTE. At 1440 and 402 (on the phone a column's head is its pill:
// each page is visited, and Questions' head is on Ideas'), dark and light, on two sample states: the default (Ideas,
// Queued, In progress filled, Questions empty) and ?bare&questions (the three empty, Questions filled). Twice: "before"
// puts main's empty-line padding back (p-xs, injected: the only difference) and is expected to fail; "after" is this
// branch. Shots with a guide line on the column's edge into <out>/<before|after>-<tag>[-<page>].png; PASS/FAIL into
// <out>/results.txt; exits non-zero on an "after" FAIL or a page error. Run by t67-pc.sh on the PC.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't67-out');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
// main's empty lines, for "before"
const STILL = '.rmb .rm-ring { animation: none !important; }';
const MAIN = '.rmb .column p.type-caption { padding-left: var(--spacing-xs) !important; padding-right: var(--spacing-xs) !important; }';

/** In the page: for each column (and Questions) in view, the edge it should keep and where its glyph, empty line and
 *  first card's text start; and where Your work's front card's text starts. */
const measure = p => p.evaluate(() => {
  const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > 1 && r.left < innerWidth - 1; };
  const textX = e => e.getBoundingClientRect().left + parseFloat(getComputedStyle(e).paddingLeft);
  const EMPTY = /^(No |Nothing |Nobody)/;
  const front = [...document.querySelectorAll('section[aria-label="Your work"] [data-stack] .card')].filter(vis)
    .sort((a, z) => a.getBoundingClientRect().left - z.getBoundingClientRect().left)[0];
  const boxes = [...document.querySelectorAll('.column'), ...document.querySelectorAll('[data-questions]')].filter(vis);
  const cols = boxes.map(box => {
    const column = box.closest('.column');
    // a column's own parts are outside Questions; Questions' are inside it
    const own = e => box.matches('[data-questions]') ? true : !e.closest('[data-questions]');
    const head = [...box.querySelectorAll('header.col-head')].find(own);
    const empty = [...box.querySelectorAll('p.type-caption')].find(e => own(e) && vis(e) && EMPTY.test(e.textContent));
    const card = [...box.querySelectorAll('.card, .fold-row')].find(e => own(e) && vis(e));
    const name = box.matches('[data-questions]') ? 'Questions' : (box.getAttribute('aria-label') ?? box.closest('section[aria-label]')?.getAttribute('aria-label') ?? '?');
    return {
      name, edge: textX(column) + 24,
      glyph: head ? head.querySelector('svg').getBoundingClientRect().left : null,
      empty: empty ? textX(empty) : null, card: card ? textX(card) : null,
    };
  });
  return { stack: front ? textX(front) : null, cols };
});
const guide = (p, xs) => p.evaluate(xs => {
  document.querySelectorAll('[data-t67-guide]').forEach(g => g.remove());
  for (const x of xs) {
    const g = document.createElement('div'); g.setAttribute('data-t67-guide', '');
    g.style.cssText = `position:absolute;left:${x}px;top:0;width:1px;height:${document.documentElement.scrollHeight}px;background:#ff2d55;z-index:9999;pointer-events:none`;
    document.body.appendChild(g);
  }
}, xs);

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const pass of ['before', 'after']) {
    for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
      for (const mode of ['dark', 'light']) {
        for (const [state, query] of [['filled', ''], ['empty', '&bare&questions']]) {
          const tag = `${label}-${mode}-${state}`;
          const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { deviceScaleFactor: 2 }) });
          const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${pass} ${tag}: ${e.message}`));
          await p.goto(base + `?mode=${mode}${query}`, { waitUntil: 'networkidle' });
          if (pass === 'before') await p.addStyleTag({ content: MAIN });
          // In progress's ring turns while anyone is active: a turned square's box is wider, so it's stopped to measure
          await p.addStyleTag({ content: STILL });
          await pause(1200);
          const pages = phone ? ['Ideas', 'Queued', 'In progress'] : [null];
          for (const [i, page] of pages.entries()) {
            const at = page ? `${tag} ${page}` : tag;
            const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${pass} ${at}: ${n}`);
            if (phone) {
              const pill = p.locator('nav[aria-label="Columns"] [data-pill]').nth(i), c = await pill.boundingBox();
              await p.touchscreen.tap(c.x + c.width / 2, c.y + c.height / 2); await pause(900);
            }
            const m = await measure(p);
            check(`a column in view (${m.cols.map(c => c.name).join(', ') || 'none'})`, m.cols.length > 0);
            for (const c of m.cols) {
              const parts = [['glyph', c.glyph], ['empty line', c.empty], ['first card\'s text', c.card]].filter(([, x]) => x !== null);
              check(`${c.name}: ${parts.map(([n, x]) => `${n} ${x.toFixed(1)}`).join(', ')} on its edge ${c.edge.toFixed(1)}`,
                parts.length > 0 && parts.every(([, x]) => Math.abs(x - c.edge) <= 1));
              if (m.stack !== null) results.push(`NOTE ${pass} ${at}: Your work's cards' text at ${m.stack.toFixed(1)}, ${(c.edge - m.stack).toFixed(1)}px left of ${c.name}'s edge`);
            }
            await guide(p, [...new Set(m.cols.map(c => Math.round(c.edge * 2) / 2))]);
            await p.screenshot({ path: `${out}/${pass}-${tag}${page ? '-' + page.replace(' ', '-').toLowerCase() : ''}.png`, fullPage: true });
          }
          await ctx.close();
        }
      }
    }
  }
} finally { await b.close(); server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL after') || r.startsWith('FAIL page')) ? 1 : 0);
