// T928: a run card says what its Done also runs: on its For you card, over Done, and under its steps when opened. One item
// with a `verify`, the same one without, and one with a `verify` too long for the card (there Done is out of the card, never
// under a command cut short), dark. Frames into $HEAVY_OUT, <frame>-{before,after}.png:
//   {verify,none,long}-{card,open}-{390,1440}
// Usage: node e2e/t928.mjs <base's built dist> [picture…]   (from board/ on the PC; t928-pc.sh builds both). Every check runs;
// pictures named (long-card-390-after) are the only ones saved.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const out = process.env.HEAVY_OUT, only = process.argv.slice(3);
const none = {
  id: 'R30', title: 'Rebuild the search index on staging', what: 'The new index needs one rebuild before staging can use it. Checked: the script ran on a copy.',
  commands: ['cd ~/Projects/sample-app', 'pnpm --filter search run reindex --env staging'],
};
const runs = { verify: { ...none, verify: 'test -f dist/search/index.json && grep -q \'"version": 3\' dist/search/index.json' }, none };
runs.long = { ...none, verify: Array.from({ length: 40 }, (_, i) => `test -f dist/search/shard-${i + 1}/index.json`).join(' && ') };
const state = JSON.parse(fs.readFileSync(new URL('./fixture/state.json', import.meta.url)));
state.watch.runs = [];
state.questions = [];

const dir = fs.mkdtempSync((process.env.TMPDIR ?? '/tmp') + '/t928-');
const servers = [];
async function serve(name, phase) {
  const file = `${dir}/${name}.json`;
  fs.writeFileSync(file, JSON.stringify({ ...state, queue: { ...state.queue, decide: [], look: [], run: [runs[name]] } }));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, ...(phase === 'before' && { FIXTURE_DIST: process.argv[2] }) } });
  servers.push(server);
  server.stderr.pipe(process.stderr);
  return String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
}

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
async function shoot(name, phase, width, url) {
  const phone = width === 390, tag = at => `${name}-${at}-${width}-${phase}`;
  const page = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, colorScheme: 'dark' });
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await page.clock.setFixedTime(new Date(state.recordedAt));
  await page.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('#rm-startup').waitFor({ state: 'detached', timeout: 12000 });
  await page.locator('.fy-bar').click();
  await page.waitForTimeout(1200);
  const save = at => only.length && !only.includes(tag(at)) ? null : page.screenshot({ path: `${out}/${tag(at)}.png` });
  /** The line in `root`: there only on this branch's build with a verify, seen whole, in a monospace face, and above `under`. */
  const check = async (at, root, over, under) => {
    const line = root.locator('[data-run-verify]');
    const want = phase === 'after' && name !== 'none';
    assert.equal(await line.count(), want ? 1 : 0, tag(at));
    if (!want) return;
    assert.equal(await line.textContent(), 'Done also runs ' + runs[name].verify, tag(at));
    assert.match(await line.locator('code').evaluate(e => getComputedStyle(e).fontFamily), /mono/i, tag(at));
    assert.ok(await line.evaluate(e => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth + 1), tag(at) + ': cut short');
    const box = async l => l.boundingBox(), b = await box(line), o = await box(over), u = await box(under);
    assert.ok(o.y + o.height <= b.y + 1 && b.y + b.height <= u.y + 1, tag(at) + ': out of place');
  };
  const front = page.locator('.fy-deck-card[data-depth="0"]');
  if (name === 'long' && phase === 'after') {
    const [done, card] = await Promise.all([front.locator('[data-pick="Done"]').boundingBox(), front.locator('.fy-more').boundingBox()]);
    assert.ok(done.y >= card.y + card.height, tag('card') + ': Done shows under a command cut short');
  }
  await check('card', front, front.locator('.line'), front.locator('[data-pick="Done"]'));
  await save('card');
  await front.locator('[data-card-title]').click();
  const dialog = page.getByRole('dialog').filter({ hasText: none.title }).last();
  await dialog.getByRole('button', { name: 'Copy command 1' }).waitFor();
  await page.waitForTimeout(1200);
  await save('open');
  // a long one scrolls between the header and the actions, and says it does; its end is read over Done
  if (name === 'long' && phase === 'after') await dialog.locator('[data-dialog-scroll][data-scrolls]').evaluate(e => { e.scrollTop = e.scrollHeight; });
  await check('open', dialog, dialog.locator('ol').last(), dialog.getByRole('button', { name: 'Done', exact: true }));
  await page.close();
  console.log('ok', tag('*'));
}

try {
  await Promise.all(Object.keys(runs).map(async name => {
    for (const phase of ['before', 'after']) {
      const url = await serve(name, phase);
      for (const width of [390, 1440]) await shoot(name, phase, width, url);
    }
  }));
} finally {
  await browser.close();
  for (const s of servers) s.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
