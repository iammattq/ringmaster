#!/usr/bin/env node
// T22, T647: Your work with no items folds away: no head, no box, out of the accessibility tree, the Features | Project
// switch sitting where the section was; with one item the section is open and its card shows. Desktop and phone. On the
// PC (a browser), through pc.sh, after the page is built: node e2e/empty-check.mjs <out>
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
  s.queue = { ...s.queue, decide: s.queue.decide.slice(0, n), look: [], run: [], hidden: {} };
  s.questions = (s.questions ?? []).map(q => ({ ...q, read: true }));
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
      // the launch screen lies over the page until it's ready: shoot after it's gone
      await p.getByText('Connecting to your agents').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await pause(1200);
      const reveal = p.locator('[data-work-reveal]').first();
      const section = p.locator('section[aria-label="Your work"]').first();
      const box = await reveal.evaluate(e => ({ phase: e.dataset.workReveal, h: Math.round(e.getBoundingClientRect().height), top: Math.round(e.getBoundingClientRect().top), hidden: e.getAttribute('aria-hidden') === 'true', inert: e.hasAttribute('inert') }));
      const switchTop = await p.locator('[data-view-switch]').first().evaluate(e => Math.round(e.getBoundingClientRect().top));
      sizes[label + n] = { ...box, switchTop };
      check(`${label}, ${n} items: Your work is ${n === 0 ? 'folded away' : 'open'} (${box.phase}, ${box.h}px)`, n === 0 ? box.phase === 'closed' && box.h === 0 : box.phase === 'open' && box.h > 0);
      check(`${label}, ${n} items: ${n === 0 ? 'out of' : 'in'} the accessibility tree`, n === 0 ? box.hidden && box.inert : !box.hidden && !box.inert);
      check(`${label}, ${n} items: the dashed box is gone`, (await p.locator('[data-empty-stack]').count()) === 0 && (await p.getByText('No tasks for you right now').count()) === 0);
      if (n === 1) check(`${label}: the item's card shows`, await section.locator('.card.compact').first().isVisible());
      await p.screenshot({ path: `${out}/${n === 0 ? 'empty' : 'one-item'}-${label}.png`, clip: { x: 0, y: 0, width, height: Math.min(600, width > 500 ? 900 : 844) } });
      await p.close();
    }
  }
  for (const label of ['desktop', 'phone']) {
    const e = sizes[label + 0], c = sizes[label + 1];
    // the switch sits the same gap under Your work's bottom edge either way: folded away, it moves up into the section's place
    check(`${label}: the switch moves up into the section's place (gap under the section: empty ${e.switchTop - e.top}, open ${c.switchTop - c.top - c.h})`, Math.abs((e.switchTop - e.top) - (c.switchTop - c.top - c.h)) <= 1);
  }
} finally {
  await b.close();
  servers.forEach(s => s.kill());
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(results.every(Boolean) ? 0 : 1);
