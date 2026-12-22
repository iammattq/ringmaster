// T841: a run's commands as numbered steps, in order, on a named machine: opened from its For you card on main's build and
// this branch's, dark. Checks the line over them and the numbers. Frames into $HEAVY_OUT, <name>-<width>-{before,after}:
//   where-{390,1440}   two commands, on a named machine
//   plain-{390,1440}   the same two, no machine named
//   one-390            a single command
// Usage: node e2e/t841.mjs <main's built dist> [names…]   (only the runs named, else all; from board/ on the PC; t841-pc.sh builds both)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const out = process.env.HEAVY_OUT;
// modelled on R-ios-signing2, the run the designer asked about
const two = {
  id: 'R30', title: 'TestFlight setup: make three files at Apple, then install them',
  what: 'Download the certificate, the profile and the key from Apple first. The last command checks all three and puts them in place.\n\nPress Done when it says **READY**. Paste no key or file into a note or chat.',
  commands: ['cd ~/Projects/a-game', 'tools/setup.sh install ~/Downloads/AuthKey_*.p8 ~/Downloads/*.cer ~/Downloads/*.mobileprovision'],
};
const runs = {
  where: { ...two, where: 'your Mac' },
  plain: two,
  one: { id: 'R31', title: 'Restart the map preview', what: 'The map preview needs a restart to show the new build.', where: 'the laptop', commands: ['systemctl --user restart map-preview'] },
};
const LEADS = { where: 'In a terminal on your Mac, run these in order:', plain: 'In a terminal, run these in order:', one: 'In a terminal on the laptop, run this:' };
const state = JSON.parse(fs.readFileSync(new URL('./fixture/state.json', import.meta.url)));
state.watch.runs = [];
state.questions = [];

const dir = fs.mkdtempSync('/tmp/t841-');
const servers = [];
async function serve(name, phase) {
  const file = `${dir}/${name}.json`;
  fs.writeFileSync(file, JSON.stringify({ ...state, queue: { ...state.queue, decide: [], look: [], run: [runs[name]] } }));
  const env = { ...process.env, FIXTURE_STATE: file, ...(phase === 'before' && { FIXTURE_DIST: process.argv[2] }) };
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env });
  servers.push(server);
  server.stderr.pipe(process.stderr);
  return String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
}

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
async function shoot(name, phase, width, url) {
  const phone = width === 390, tag = `${name}-${width}-${phase}`;
  const page = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, colorScheme: 'dark' });
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await page.clock.setFixedTime(new Date(state.recordedAt));
  await page.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('#rm-startup').waitFor({ state: 'detached', timeout: 12000 });
  await page.locator('.fy-bar').click();
  await page.waitForTimeout(800);
  await page.locator('.fy-deck-card[data-depth="0"] [data-card-title]').click();
  const dialog = page.getByRole('dialog').filter({ hasText: runs[name].title }).last();
  await dialog.getByRole('button', { name: 'Copy command 1' }).waitFor();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/${tag}.png` });
  const n = runs[name].commands.length;
  assert.equal(await dialog.getByRole('button', { name: /^Copy command/ }).count(), n, tag);
  const leads = await dialog.locator('[data-run-lead]').allTextContents(), steps = await dialog.locator('[data-run-step]').allTextContents();
  assert.deepEqual(leads, phase === 'after' ? [LEADS[name]] : [], tag);
  assert.deepEqual(steps, phase === 'after' ? runs[name].commands.map((_, i) => String(i + 1)) : [], tag);
  if (phase === 'after') for (const el of await dialog.locator('[data-run-lead], [data-run-step]').all()) assert.ok(await el.isVisible(), tag);
  await page.close();
  console.log('ok', tag);
}

try {
  await Promise.all((process.argv.length > 3 ? process.argv.slice(3) : Object.keys(runs)).map(async name => {
    for (const phase of ['before', 'after']) {
      const url = await serve(name, phase);
      for (const width of name === 'one' ? [390] : [390, 1440]) await shoot(name, phase, width, url);
    }
  }));
} finally {
  await browser.close();
  for (const s of servers) s.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
