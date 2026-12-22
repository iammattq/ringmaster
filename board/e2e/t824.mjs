// T824: the Flow map's Ready, Release, Deploy and Prod stations and their panels, on the board's own state (today's
// data, in T824_LIVE_B64: t824-pc.sh) and on the same state with a sample deploy command.
// Run from board/ after pnpm build, on the PC. `--before` (FIXTURE_DIST: the base's build) takes only the before frames
// of the real board, with the same state, sizes, theme and steps.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { centre, key } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before');
const tag = before ? 'before' : 'after';
const { state, notes } = JSON.parse(gunzipSync(Buffer.from(process.env.T824_LIVE_B64, 'base64')));
const [newest, live] = state.completed.releases.map(r => r.tag);
const [next, ...later] = state.doneGroups.filter(g => g.status === 'planned');

// A project that deploys: the tag before the newest is the one in production, the newest waits.
const deploys = structuredClone(state);
deploys.project.name = 'sample-deploy';
deploys.releases.deploy = { next: { version: newest, command: `ringmaster release deploy ${newest}` },
  versions: { [live]: { deployedAt: state.completed.releases[1].date + 'T18:00:00.000Z' } } };

const dir = fs.mkdtempSync('/tmp/t824-'); // the state is the designer's: it leaves nothing in the output
async function serve(name, s) {
  const file = dir + '/' + name + '.json';
  fs.writeFileSync(file, JSON.stringify(s));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, T824_LIVE_B64: '', FIXTURE_STATE: file } });
  server.stderr.pipe(process.stderr);
  return { server, url: String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0] };
}
const servers = { today: await serve('today', state), ...(!before && { sample: await serve('sample', deploys) }) };
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });

try {
  await Promise.all([1440, 390].flatMap(width => Object.keys(servers).map(async name => {
    const phone = width === 390, height = phone ? 844 : 900, sample = name === 'sample';
    const p = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: true, colorScheme: 'dark' });
    p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
    await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
    // the release notes as the board serves them, from the same day's files
    let gone = false;
    await p.route('**/api/knowledge*', r => {
      const text = !gone && notes[new URL(r.request().url()).searchParams.get('slug')];
      return text ? r.fulfill({ contentType: 'text/plain; charset=utf-8', body: text }) : r.fulfill({ status: 404, body: 'none' });
    });
    await p.goto(servers[name].url + '/?mode=dark', { waitUntil: 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await p.getByRole('tab', { name: 'Flow', exact: true }).click();
    await p.waitForSelector('.flow-map .stop');
    await p.waitForTimeout(2500);
    // a rerun (--resume) keeps the frames already taken; FRAMES: only these, "today-stations-390 sample-prod-1440"
    const shot = async frame => { if (process.env.FRAMES && !process.env.FRAMES.split(' ').includes(`${name}-${frame}-${width}`)) return; const path = `${out}/${name}-${frame}-${width}-${tag}.png`; if (!fs.existsSync(path)) await p.screenshot({ path }); };
    const level = async want => {
      await p.waitForTimeout(700);
      assert.equal(await p.locator('.flow-map').getAttribute('data-level'), String(want));
    };
    const press = async at => { if (phone) await at.tap(); else await at.click(); };
    // T823: a station's click opens its panel at any zoom, and the panel stays until its ×
    const home = async () => {
      if (await p.locator('.flow-close').count()) await p.locator('.flow-close').click();
      await key(p, 'Home');
      await level(0);
    };
    // the four stations: on the phone, the end of its column. T831: no page to scroll, there the map is swiped
    const end = async (i = 7) => {
      await p.evaluate(phone => scrollTo(0, phone ? document.body.scrollHeight : 0), phone);
      if (phone && !before) await centre(p, p.locator(`[data-station="${i}"] .ring`));
    };
    const panel = async i => {
      await end(i);
      await p.waitForTimeout(300);
      await press(p.locator(`[data-station="${i}"] .ring`));
      if (before) {
        await level(1);
        await key(p, '+');
      }
      await p.waitForSelector('.flow-panel');
      await level(before ? 2 : 0);
      await p.mouse.move(5, 5);
      await p.waitForTimeout(300);
    };
    const text = q => p.locator(q).textContent();
    const versions = () => p.locator('.flow-panel .flow-version').evaluateAll(l => l.map(e => e.dataset.version));
    const count = q => p.locator('.flow-panel ' + q).count();

    if (!before) {
      assert.deepEqual(await p.locator('[data-station] .station-label > text:first-child').allTextContents(),
        ['Queued', 'Building', 'Review', 'PR checks', 'Landing CI', 'Ready', 'Release', 'Deploy', 'Prod']);
      assert.equal(await text('[data-station="7"] .count'), '1');
      // T835: Prod's node is a check, its version in its caption; all of it on screen
      assert.equal(await p.locator('[data-station="8"] .count').count(), 0);
      assert.match(await text('[data-station="8"] .caption'), sample ? /^v\S+ · deployed \d/ : /^Not recorded$/);
      if (sample) assert.ok((await text('[data-station="8"] .caption')).startsWith(live + ' '));
      const [ring, name, caption] = await p.evaluate(() => ['.ring', '.station-label > text', '.caption'].map(q => {
        const b = document.querySelector('[data-station="8"] ' + q).getBoundingClientRect(); return { left: b.left, right: b.right }; }));
      for (const b of [ring, name, caption]) assert.ok(b.left >= 0 && b.right <= width, 'Prod is cut off: ' + JSON.stringify(b));
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width);
    }
    await end();
    await p.waitForTimeout(400);
    await shot('stations');
    for (const [i, frame] of [[5, 'ready'], [6, 'release'], [7, 'deploy'], [8, 'prod']]) {
      if (before && i === 8) continue;
      await panel(i);
      if (!before && i === 5) {
        assert.deepEqual(await versions(), later.map(g => g.version));
        assert.equal(await count('button:not(.flow-close)'), 0);
      }
      if (!before && i === 6) {
        assert.deepEqual(await versions(), [next.version]);
        assert.equal(await count('[data-release-open]'), 1);
      }
      if (!before && i === 7) {
        assert.deepEqual(await versions(), [newest]);
        assert.equal(await count('[data-deploy-open]'), sample ? 1 : 0);
      }
      if (!before && i === 8) {
        if (sample) {
          await p.waitForSelector('[data-notes="ready"]');
          assert.match(await text('.flow-notes'), /Fixes|Features/);
          assert.equal(await count('.flow-past > details'), state.completed.releases.length - 2);
        } else assert.match(await text('.flow-panel-body > p'), /isn’t recorded/);
      }
      if (!sample || i >= 7) await shot(frame);
      await home();
    }
    if (sample) {
      // a version with no notes file says so
      gone = true;
      await panel(8);
      await p.waitForSelector('[data-notes="missing"]');
      await home();
      if (!phone) {
        // a drag that ends on Prod is no click on it
        const b = await p.locator('[data-station="8"] .ring').boundingBox();
        await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await p.mouse.down();
        await p.mouse.move(b.x + b.width / 2 + 60, b.y + b.height / 2, { steps: 8 });
        await p.mouse.up();
        await level(0);
        assert.equal(await p.locator('.flow-panel').count(), 0, 'the drag opened Prod');
        await home();
        // from the keyboard
        await p.locator('[data-station="8"]').focus();
        await p.keyboard.press('Enter');
        await p.waitForSelector('[data-notes]');
      }
    }
    console.log(name, width, 'ok');
    await p.close();
  })));
} finally {
  await browser.close();
  for (const { server } of Object.values(servers)) server.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
