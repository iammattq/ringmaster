#!/usr/bin/env node
// The preview build (pnpm build:demo) checked in a browser, on the PC: built with the sample fixture as its snapshot,
// served as plain static files (no API at all), then a drag, an answer and a park, which must work in memory.
//   sh -c 'cd board && pnpm build:demo && node e2e/demo-check.mjs'
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { openAdd, sendOf } from './add-menu.mjs';
import { show } from './flow-lib.mjs';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-demo');
// the sample fixture as the preview's snapshot, its images beside it
fs.mkdirSync(path.join(dist, 'demo'), { recursive: true });
const s = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
for (const l of s.queue.look) for (const k of ['screenshot', 'target']) { fs.copyFileSync(path.join(here, 'fixture', l[k]), path.join(dist, 'demo', l[k])); l[k] = 'demo/' + l[k]; }
fs.writeFileSync(path.join(dist, 'demo', 'state.json'), JSON.stringify(s));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'].find(p => p && fs.existsSync(p));
const results = [], check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${n}`), pause = ms => new Promise(r => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [], api = [];
  p.on('pageerror', e => errors.push(e.message));
  p.on('request', r => { if (r.url().includes('/api/')) api.push(r.url()); });
  await p.goto(base, { waitUntil: 'networkidle' }); await show(p, 'Kanban'); await pause(800);
  // the preview note is a card in the bell's popover (T75): waiting, and there once the bell opens
  check('the preview note waits in the bell', ((await p.locator('[data-notify]').first().getAttribute('data-notices')) ?? '').split(' ').includes('preview'));
  await p.locator('[data-notify] > button').first().click(); await pause(800);
  check('…and shows as its card', (await p.locator('[data-notice="preview"]').getByText("Preview: changes aren't saved", { exact: false }).count()) === 1);
  await p.keyboard.press('Escape'); await pause(600);
  // To do's pile: its top note (T5) dragged into Queued lands there
  const top = p.locator('[data-stack-card="T5"]').first(), a = await top.boundingBox(), t = await p.getByRole('region', { name: 'Queued', exact: true }).boundingBox();
  const from = { x: a.x + a.width / 2, y: a.y + a.height / 2 }, to = { x: t.x + t.width / 2, y: t.y + 120 };
  await p.mouse.move(from.x, from.y); await p.mouse.down();
  for (let i = 1; i <= 25; i++) { await p.mouse.move(from.x + (to.x - from.x) * i / 25, from.y + (to.y - from.y) * i / 25); await pause(16); }
  await pause(200); await p.mouse.up(); await pause(1200);
  check('a drag into Queued lands, in memory', (await p.getByRole('list', { name: 'Queued' }).getByText('The comment box cuts off long text').count()) === 1);
  await p.getByText('Primary button colour').first().click(); await pause(900);
  await p.getByRole('dialog').getByRole('button', { name: 'Teal', exact: true }).click(); await pause(1200);
  check('an answered card collapses out', (await p.getByText('Primary button colour').count()) === 0);
  // a new task, in the + window (T259; its Idea tab went with the old shape, T541)
  { const f = await openAdd(p, 'task'); await f.locator('#add-task-text').fill('Parked in the preview'); await sendOf(p, 'task').click(); await pause(1100); }
  check('queueing adds a card', (await p.getByText('Parked in the preview').count()) === 1);
  await p.getByText('Onboarding, second pass').first().click(); await pause(1200);
  const w = await p.getByRole('dialog').locator('img').evaluateAll(els => els.map(e => e.naturalWidth));
  check('the look shows both images from beside the page', w.length === 2 && w.every(x => x > 0));
  await p.keyboard.press('Escape'); await pause(600);
  await p.reload({ waitUntil: 'networkidle' }); await show(p, 'Kanban'); await pause(800);
  check('a reload starts over', (await p.getByText('Primary button colour').count()) === 1 && (await p.getByText('Parked in the preview').count()) === 0);
  check('no call to a server', api.length === 0);
  if (errors.length) results.push('FAIL page errors: ' + [...new Set(errors)].join(' | '));
} finally { await b.close(); server.close(); }
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
