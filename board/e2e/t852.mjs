// T852: a card built by a session outside the pool, on a real board. Run from board/ on the PC (t852-pc.sh):
//   node e2e/t852.mjs <main's dist> <before.json> <after.json>
// Each JSON is one project's readState(root, { readOnly: true }) with recordedAt added, read at the same moment: before by main's core, after by
// this branch's. They hold a project's private data: never commit them.
// Pictures, dark, 1440: {kanban,flow}-{before,after}.png.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { show } from './flow-lib.mjs';

const [, , dist, ...files] = process.argv, out = process.env.HEAVY_OUT;
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });
let failed = 0;
await Promise.all(['before', 'after'].map(async (name, i) => {
  const { recordedAt } = JSON.parse(fs.readFileSync(files[i], 'utf8'));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, ...(name === 'before' && { FIXTURE_DIST: dist }), FIXTURE_STATE: files[i], FIXTURE_NOW: recordedAt, FIXTURE_PULSE_MS: '0' } });
  server.stderr.pipe(process.stderr);
  try {
    const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+?(?=\/?\s|$)/)[0];
    const p = await (await browser.newContext({ viewport: { width: 1440, height: 1100 }, colorScheme: 'dark', reducedMotion: 'reduce' })).newPage();
    p.setDefaultTimeout(10000);
    p.on('pageerror', e => { failed++; console.log(`FAIL ${name}: page error: ${e.message}`); });
    await p.clock.setFixedTime(new Date(recordedAt));
    await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
    await p.goto(url + '/?mode=dark', { waitUntil: 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    for (const view of ['Kanban', 'Flow']) {
      await show(p, view);
      await p.evaluate(() => document.fonts.ready);
      await p.waitForTimeout(1500);
      await p.screenshot({ path: `${out}/${view.toLowerCase()}-${name}.png` });
    }
  } catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); } finally { server.kill(); }
}));
await browser.close();
process.exit(failed ? 1 : 0);
