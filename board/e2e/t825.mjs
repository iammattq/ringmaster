// T825: Release… pressed on the kanban's Done and on the Flow map's Release station, at 1440 and 390: the release dialog
// opens for that version, and closes again. The dialog's own Release is never pressed. Run from board/ on the PC
// (t825-pc.sh). Boards: `sample` (the ideas fixture, its ready version behind `next`, as in the report) and, when
// T825_LIVE_B64 holds this project's state, `today`. `--before` (FIXTURE_DIST: the base's build) shows the fault: the
// press opens nothing. Frames: today's (else the sample's) button and what the press opens, at 1440.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { centre, key, show } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before'), tag = before ? 'before' : 'after';

// the sample's ready v0.37.0, with `next` moved past it as a feature landed after it moves it
const sample = JSON.parse(fs.readFileSync(new URL('./fixture/ideas.json', import.meta.url), 'utf8'));
sample.releases.next = 'v0.38.0';
const boards = { sample, ...(process.env.T825_LIVE_B64 && { today: JSON.parse(gunzipSync(Buffer.from(process.env.T825_LIVE_B64, 'base64'))) }) };
const framed = boards.today ? 'today' : 'sample';

const dir = fs.mkdtempSync('/tmp/t825-'); // the state is the designer's: it leaves nothing in the output
async function serve(name, s) {
  const file = dir + '/' + name + '.json';
  fs.writeFileSync(file, JSON.stringify(s));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, T825_LIVE_B64: '', FIXTURE_STATE: file } });
  server.stderr.pipe(process.stderr);
  return { server, url: String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0] };
}
const servers = Object.fromEntries(await Promise.all(Object.entries(boards).map(async ([name, s]) => [name, await serve(name, s)])));
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });

try {
  await Promise.all([1440, 390].flatMap(width => Object.keys(servers).map(async name => {
    const phone = width === 390, version = boards[name].releases.cut.planned;
    assert.notEqual(boards[name].releases.next, version, `${name}: next is the cut, so this board can't show the fault`);
    const p = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, colorScheme: 'dark' });
    p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
    await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
    const press = at => (phone ? at.tap() : at.click());
    const shot = async frame => { if (phone || name !== framed) return; const path = `${out}/${frame}-${width}-${tag}.png`; if (!fs.existsSync(path)) await p.screenshot({ path }); };
    const dialog = p.getByRole('dialog').filter({ has: p.locator('[data-release-actions]') });

    async function check(view, box) {
      const button = p.locator(`${box} [data-release-open]`);
      await button.scrollIntoViewIfNeeded();
      assert.equal(await button.isEnabled(), true, `${name} ${view} ${width}: Release… is disabled`);
      await p.waitForTimeout(500);
      await shot(view + '-button');
      await press(button);
      await p.waitForTimeout(1200);
      await shot(view + '-pressed');
      assert.equal(await dialog.isVisible(), !before, `${name} ${view} ${width}: the release dialog ${before ? 'opened on the base' : "didn't open"}`);
      if (!before) {
        // the dialog is that version's, still asking: its Release isn't pressed
        assert.ok((await dialog.textContent()).includes(version));
        assert.equal(await dialog.locator('[data-release-actions]').getAttribute('data-release-actions'), 'ask');
        await p.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
      }
      console.log('ok', tag, name, view, width, version);
    }

    await p.goto(servers[name].url + '/?mode=dark', { waitUntil: 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await show(p, 'Kanban');
    if (phone) await press(p.locator('[data-pills] nav button').filter({ hasText: 'Done' }).first());
    await p.waitForTimeout(900);
    await check('kanban', `[data-release="${version}"]`);

    await press(p.getByRole('tab', { name: 'Flow', exact: true }));
    await p.waitForSelector('.flow-map .stop');
    await p.waitForTimeout(2500);
    if (phone) await centre(p, p.locator('[data-station="6"] .ring')); // T831: the map is dragged, there is no page to scroll
    await p.waitForTimeout(300);
    await press(p.locator('[data-station="6"] .ring'));
    await p.waitForTimeout(700);
    await key(p, '+');
    await p.waitForSelector('.flow-panel');
    await p.waitForTimeout(700);
    await check('flow', `.flow-panel [data-version="${version}"]`);
    await p.close();
  })));
} finally {
  await browser.close();
  for (const { server } of Object.values(servers)) server.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
