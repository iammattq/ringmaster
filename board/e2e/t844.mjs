// T844: on the Flow map a mouse's wheel only zooms, about the pointer, whether it turns in notches or in the small steps of
// a smooth one (and of a trackpad's two fingers); sideways it pans. Each painted frame is read. Chromium and WebKit, at
// 1440×900 and in a narrow window with a mouse.
// Run from board/ after pnpm build, on the PC (t844-pc.sh). `--before` (FIXTURE_DIST: the base's build) takes the before
// strip and asserts nothing. The strips are WebKit's at 1440×900: a scripted wheel straight up or down in Chromium says it is
// a notch, whatever its size, so there the small steps of a smooth one are those with a drift.
import { chromium, webkit } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { board, ringOf, show } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT, before = process.argv.includes('--before'), tag = before ? 'before' : 'after';
const file = `${out}/t844-${tag}.json`;
fs.writeFileSync(file, JSON.stringify(board([['building', 'eng1'], ['building', 'eng2'], ['building', 'eng3'], ['review', 'eng5'],
  ['review', undefined, 'pm'], ['checks', 'eng7'], ['landing', 'eng9']])));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file } });
server.stderr.pipe(process.stderr);
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
fs.rmSync(file);
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));

async function run(name, browser, width) {
  const height = width === 390 ? 844 : 900, who = `${tag} ${name} ${width}`;
  // Playwright's desktop WebKit hangs on the board's service worker
  const p = await browser.newPage({ viewport: { width, height }, colorScheme: 'dark', serviceWorkers: 'block' });
  p.on('pageerror', e => { console.error(who, e); process.exitCode = 1; });
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await show(p, 'Flow');
  await p.waitForSelector('.flow-map .stop');
  await p.waitForTimeout(2500);

  const at = (await ringOf(p, 2)).map(Math.round), cells = [];
  /** What `turn` does to the map: its end, and over every painted frame how far the point under the pointer strays from it. */
  const gesture = async (what, turn) => {
    await p.mouse.move(...at);
    await p.evaluate(() => {
      const world = document.querySelector('.flow-map > svg > g'), frames = window.__frames = [];
      window.__on = true;
      const read = () => { const { a, e, f } = world.getScreenCTM(); frames.push([a, e, f]); if (window.__on) requestAnimationFrame(read); };
      read();
    });
    await turn();
    await p.waitForTimeout(500);
    const frames = await p.evaluate(() => { window.__on = false; return window.__frames; });
    const [a, e, f] = frames[0], [k, x, y] = frames.at(-1), point = [(at[0] - e) / a, (at[1] - f) / a];
    const strayed = Math.max(...frames.map(([k, x, y]) => Math.hypot(x + point[0] * k - at[0], y + point[1] * k - at[1])));
    const got = { zoomed: +(k / a).toFixed(3), strayed: +strayed.toFixed(3), x: +(x - e).toFixed(2), y: +(y - f).toFixed(2), frames: new Set(frames.map(String)).size };
    console.log(who, what, JSON.stringify(got));
    return got;
  };
  const wheel = (n, dx, dy, ms, seen) => async () => {
    for (let i = 0; i < n; i++) { await seen?.(i); await p.mouse.wheel(dx, dy); await p.waitForTimeout(ms); }
    await seen?.(n);
  };
  const zooms = (got, by, what) => {
    if (before) return;
    assert.ok(Math.abs(got.zoomed / by - 1) < .03, `${who} ${what}: zoomed ${got.zoomed}, not ${by}`);
    assert.ok(got.strayed < .5, `${who} ${what}: the point under the pointer went ${got.strayed} px off`);
  };

  const pictured = name === 'webkit' && width === 1440;
  const look = pictured && (async i => { if (i % 10 === 0) cells.push([`${i} steps of 4 px`, (await p.screenshot({ type: 'jpeg', quality: 90 })).toString('base64')]); });
  zooms(await gesture('smooth wheel in, 30 steps of 4 px', wheel(30, 0, -4, 16, look || undefined)), 1.25, 'smooth wheel in');
  if (pictured) {
    const q = await browser.newPage({ viewport: { width: 1476, height: 600 } });
    await q.setContent(`<style>body{margin:0;padding:12px;background:#444;color:#fff;font:14px sans-serif}h1{font-size:18px;margin:0 0 8px}
      div{display:grid;grid-template-columns:720px 720px;gap:12px}span{position:relative}img{display:block;width:100%}
      i{position:absolute;width:26px;height:26px;margin:-15px;border:2px solid #ff0;border-radius:50%;left:${at[0] / 2}px;bottom:${(height - at[1]) / 2}px}</style>
      <h1>${tag}: a smooth wheel turned up over Review (the yellow ring is the pointer)</h1><div>`
      + cells.map(([label, data]) => `<span>${label}<img src="data:image/jpeg;base64,${data}"><i></i></span>`).join('') + '</div>');
    await q.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth));
    await q.screenshot({ path: `${out}/smooth-wheel-1440-${tag}.png`, fullPage: true });
    await q.close();
  }
  if (!before) {
    zooms(await gesture('three notches in', wheel(3, 0, -120, 60)), 1.25 ** 3, 'notches in');
    zooms(await gesture('three notches out', wheel(3, 0, 120, 60)), 1.25 ** -3, 'notches out');
    zooms(await gesture('a drifting scroll out, 30 steps of 1, 4 px', wheel(30, 1, 4, 16)), .8, 'drifting scroll out');
    const aside = await gesture('sideways, 10 steps of 10, 1 px', wheel(10, -10, 1, 16));
    assert.ok(aside.zoomed === 1 && Math.abs(aside.x - 100) < 1 && !aside.y, `${who}: a sideways scroll does not pan sideways alone`);
    await p.keyboard.down('Shift');
    const shifted = await gesture('shift and a notch', wheel(1, 0, 120, 16));
    await p.keyboard.up('Shift');
    assert.ok(shifted.zoomed === 1 && Math.abs(shifted.x + 120) < 1 && !shifted.y, `${who}: shift and the wheel does not pan sideways alone`);
  }
  console.log(who, 'ok');
  await p.close();
}

const browsers = [];
try {
  for (const [name, engine] of before ? [['webkit', webkit]] : [['chromium', chromium], ['webkit', webkit]]) {
    const browser = await engine.launch(name === 'chromium' ? { executablePath } : {});
    browsers.push(browser);
    for (const width of before ? [1440] : [1440, 390]) await run(name, browser, width);
  }
} finally {
  for (const b of browsers) await b.close();
  server.kill();
}
