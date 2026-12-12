#!/usr/bin/env node
// T22: Your work with no items shows one dashed box, a stack card's height and the row's full width; with one item the box is gone and the
// card stands in its place at the same size. Desktop and phone. On the PC (a browser), through pc.sh, after the
// page is built: node e2e/empty-check.mjs <out>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(process.argv[2] ?? 'empty-out');
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-check-'));
const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
// n items in Your work: the decide list only, no looks, runs or alarms
const variant = n => {
  const s = structuredClone(raw);
  s.queue = { ...s.queue, decide: s.queue.decide.slice(0, n), look: [], run: [] };
  s.watch = { ...s.watch, runs: [] };
  const f = path.join(tmp, `state-${n}.json`);
  fs.writeFileSync(f, JSON.stringify(s));
  return f;
};
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const servers = [];
// a stopped run stops its servers too
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { servers.forEach(s => s.kill()); process.exit(1); });
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  const sizes = {};
  for (const n of [0, 1]) {
    // port 0: the server takes a free one and prints it on its first line
    const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_STATE: variant(n) }, stdio: ['ignore', 'pipe', 'inherit'] });
    servers.push(srv);
    const port = await new Promise((res, rej) => { srv.stdout.once('data', d => res(/localhost:(\d+)/.exec(String(d))?.[1] ?? rej(new Error('no port: ' + d)))); srv.once('exit', () => rej(new Error('fixture server exited'))); });
    for (const [width, label] of [[1440, 'desktop'], [390, 'phone']]) {
      const p = await b.newPage({ viewport: { width, height: width > 500 ? 900 : 844 }, deviceScaleFactor: width > 500 ? 1 : 2 });
      await p.goto(`http://localhost:${port}/`, { waitUntil: 'networkidle' });
      await pause(1200);
      const empty = p.locator('[data-empty-stack]');
      const section = p.locator('section[aria-label="Your work"]').first();
      check(`${label}, ${n} items: the empty box is ${n === 0 ? 'shown' : 'gone'}`, (await empty.count()) === (n === 0 ? 1 : 0));
      if (n === 0) {
        check(`${label}: it reads "No tasks for you right now"`, (await empty.innerText()).trim() === 'No tasks for you right now');
        check(`${label}: the old caption is gone`, (await p.getByText('Nothing waiting on you').count()) === 0);
        check(`${label}: dashed outline`, (await empty.evaluate(e => getComputedStyle(e).borderTopStyle)) === 'dashed');
      }
      const el = n === 0 ? empty : section.locator('.card.compact').first();
      sizes[label + n] = await el.evaluate(e => {
        const c = e.getBoundingClientRect();
        return { w: Math.round(c.width), h: Math.round(c.height), radius: getComputedStyle(e).borderTopLeftRadius, top: Math.round(c.top), left: Math.round(c.left) };
      });
      sizes[label + n].section = await section.evaluate(s => Math.round(s.getBoundingClientRect().height));
      sizes[label + n].rowW = await section.evaluate(s => { const c = getComputedStyle(s); return Math.round(s.getBoundingClientRect().width - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight)); });
      sizes[label + n].rowLeft = await section.evaluate(s => Math.round(s.getBoundingClientRect().left + parseFloat(getComputedStyle(s).paddingLeft)));
      const clip = await section.evaluate(s => { const c = s.getBoundingClientRect(); return { x: c.x, y: c.y, width: c.width, height: c.height }; });
      await p.screenshot({ path: `${out}/${n === 0 ? 'empty' : 'one-item'}-${label}.png`, clip });
      await p.close();
    }
  }
  for (const label of ['desktop', 'phone']) {
    const e = sizes[label + 0], c = sizes[label + 1];
    check(`${label}: the box is the card's height (${e.h} / ${c.h}) and radius (${e.radius} / ${c.radius})`, e.h === c.h && e.radius === c.radius);
    check(`${label}: no layout jump: the section is as tall (${e.section} / ${c.section}) and the box starts as low (${e.top} / ${c.top})`, e.section === c.section && e.top === c.top);
    // T611: the empty box (Board.tsx:233) spans the stack's row, which sits inset in Your work's box: it starts where the
    // first card does and ends as far in on the right (the row is the section's width less that inset on each side)
    const inset = c.left - c.rowLeft;
    check(`${label}: the box spans the row's full width (${e.w} of ${e.rowW} less the cards' inset ${inset} each side; left ${e.left} / card ${c.left})`, Math.abs(e.left - c.left) <= 1 && Math.abs(e.w - (e.rowW - 2 * inset)) <= 1);
  }
} finally {
  await b.close();
  servers.forEach(s => s.kill());
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(results.every(Boolean) ? 0 : 1);
