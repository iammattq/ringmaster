// T835: Prod on the Flow map is a check on a disc in the board's link blue, its version (or "Not recorded") in its label.
// Run from board/ after pnpm build, on the PC (t835-pc.sh). `--before` (FIXTURE_DIST: the base's build) takes the same
// frames of the base and checks nothing. Frames, each {before,after}:
//   none-{1440,390}-dark    the full map, no deploy recorded (on the phone, the end of its line)
//   live-{1440,390}-light   the same with a version deployed
//   zoom-390-dark           no deploy recorded, zoomed in twice, Prod in the middle
import { chromium, webkit } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { board, ringOf, viewOf } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT, before = process.argv.includes('--before'), tag = before ? 'before' : 'after';
const none = board([['building', 'eng1'], ['building', 'eng2'], ['review', 'eng5'], ['checks', 'eng7']]);
const live = structuredClone(none);
live.releases.deploy = { next: { version: 'v0.36.0', command: 'ringmaster release deploy v0.36.0' }, versions: { 'v0.35.0': { deployedAt: '2026-11-29T10:00:00.000Z' } } };
// the longest label a version gives
const long = JSON.parse(JSON.stringify(live).replaceAll('v0.35.0', 'v10.56.10'));
long.releases.deploy.versions['v10.56.10'].deployedAt = '2026-11-24T16:00:00.000Z';
const labels = { none: /^Not recorded$/, live: /^v0\.35\.0 · deployed \d+d$/, long: /^v10\.56\.10 · deployed \d\dd$/ };
const servers = {};
for (const [name, state] of Object.entries({ none, live, long })) {
  const file = `${out}/t835-${tag}-${name}.json`;
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file } });
  server.stderr.pipe(process.stderr);
  servers[name] = { server, url: String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0] };
  fs.rmSync(file);
}
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const engines = { chromium: await chromium.launch({ executablePath }), webkit: await webkit.launch() };

/** What Prod's node is, as styled and placed, and its contrasts. */
const node = p => p.evaluate(() => {
  const rgb = color => { const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); c.fillStyle = color; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const light = c => { const [r, g, b] = c.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
  const ratio = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
  const box = e => { const { left, top, right, bottom, width, height } = e.getBoundingClientRect(); return { left, top, right, bottom, width, height }; };
  const prod = document.querySelector('[data-station="8"]'), ring = prod.querySelector('.ring'), check = prod.querySelector('.check');
  const probe = document.createElement('i');
  probe.style.color = 'var(--color-text-link)';
  prod.closest('.rm-flow').append(probe);
  const link = rgb(getComputedStyle(probe).color), ground = rgb(getComputedStyle(document.body).backgroundColor);
  probe.remove();
  return { fill: rgb(getComputedStyle(ring).fill), stroke: rgb(getComputedStyle(ring).stroke), tick: rgb(getComputedStyle(check).stroke), link, ground,
    contrast: ratio(link, ground), ring: box(ring), other: box(document.querySelector('[data-station="7"] .ring')), check: box(check),
    label: [...prod.querySelectorAll('.station-label > text')].map(box), caption: prod.querySelector('.caption').textContent, counts: prod.querySelectorAll('.count').length };
});

/** Swipes Prod to the middle of the window. A wheel's pixels here are the screen's own, not the page's. */
async function bring(p) {
  const { width, height } = p.viewportSize(), dpr = await p.evaluate(() => devicePixelRatio);
  await p.mouse.move(width / 2, height / 2);
  const [x, y] = await ringOf(p, 8);
  await p.mouse.wheel((x - width / 2) * dpr || 1, (y - height / 2) * dpr);
  await p.mouse.move(5, 5);
  await p.waitForTimeout(500);
  const [rx, ry] = await ringOf(p, 8);
  assert.ok(Math.abs(rx - width / 2) < 100 && Math.abs(ry - height / 2) < 150, `${tag}: Prod is at ${[rx, ry]}, out of the picture`);
}

async function view([name, width, theme, engine = 'chromium', frames = true]) {
  const phone = width === 390, height = phone ? 844 : 900, say = `${name} ${width} ${theme} ${engine}`;
  const context = await engines[engine].newContext({ viewport: { width, height }, deviceScaleFactor: phone ? 3 : 2, isMobile: phone, hasTouch: phone, colorScheme: theme, serviceWorkers: 'block' });
  const p = await context.newPage();
  p.setDefaultTimeout(15000);
  p.on('pageerror', e => { console.error(say, e); process.exitCode = 1; });
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(`${servers[name].url}/?mode=${theme}&tab=project`, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  if (!await p.locator('[data-flow-switch]').count()) await p.getByRole('radio', { name: 'Project' }).click();
  await p.locator('[data-flow-switch]').click();
  await p.waitForSelector('.flow-map .stop');
  if (phone) await p.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await p.waitForTimeout(2500);
  const check = async at => {
    if (before) return;
    const n = await node(p), where = `${say} ${at}: ${JSON.stringify(n)}`;
    assert.deepEqual([n.fill, n.stroke, n.tick], [n.link, n.link, n.ground], where);
    assert.ok(n.contrast >= 3, where);
    assert.equal(n.counts, 0, where);
    assert.match(n.caption, labels[name], where);
    // a circle the size of Deploy's, the check inside it
    for (const side of ['width', 'height']) assert.ok(Math.abs(n.ring[side] - n.other[side]) < .5, where);
    assert.ok(Math.abs(n.ring.width - n.ring.height) < .5, where);
    assert.ok(n.check.left > n.ring.left && n.check.right < n.ring.right && n.check.top > n.ring.top && n.check.bottom < n.ring.bottom, where);
    if (at === 'full map') for (const b of n.label) assert.ok(b.left >= 0 && b.right <= width, 'the label is cut off: ' + where);
    console.log(`${say} ${at}: ok, "${n.caption}", blue rgb(${n.link}) on rgb(${n.ground}) ${n.contrast.toFixed(2)}:1, disc ${n.ring.width.toFixed(1)} px, label ${n.label.map(b => b.left.toFixed(0) + '-' + b.right.toFixed(0)).join(', ')}`);
  };
  await check('full map');
  if (frames) await p.screenshot({ path: `${out}/${name}-${width}-${theme}-${tag}.png` });
  if (engine === 'webkit') return context.close(); // no wheel there to bring Prod back into view with
  for (let i = 0; i < 2; i++) { await p.getByRole('button', { name: 'Zoom in', exact: true }).click(); await p.waitForTimeout(700); }
  await bring(p);
  await check(`at ${Math.round((await viewOf(p)).scale * 100)}%`);
  if (frames && name === 'none' && phone && theme === 'dark') await p.screenshot({ path: `${out}/zoom-390-dark-${tag}.png` });
  await context.close();
}
const views = [['none', 1440, 'dark'], ['live', 1440, 'light'], ['none', 390, 'dark'], ['live', 390, 'light'],
  ...(before ? [] : [['none', 1440, 'light', 'chromium', false], ['none', 390, 'light', 'chromium', false], ['live', 1440, 'dark', 'chromium', false], ['live', 390, 'dark', 'chromium', false],
    ['long', 1440, 'dark', 'chromium', false], ['long', 800, 'dark', 'chromium', false], ['long', 390, 'light', 'chromium', false], ['live', 390, 'dark', 'webkit', false], ['none', 390, 'light', 'webkit', false]])];
const done = await Promise.allSettled(views.map(view));
for (const [i, r] of done.entries()) if (r.status === 'rejected') { console.error('FAIL', views[i].join(' '), r.reason.message); process.exitCode = 1; }
await Promise.all(Object.values(engines).map(b => b.close()));
for (const { server } of Object.values(servers)) server.kill();
console.log(tag, process.exitCode ? 'FAILED' : 'ok');
