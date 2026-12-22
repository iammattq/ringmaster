// T833: a card that changes station on the Flow map travels as its own chip, about 1.8 s a hop, one hop at a time, and
// never shows twice. Every frame of each move is read from the page; the strips are the browser's own frames, 300 ms apart.
// Run from board/ after pnpm build, on the PC (t833-pc.sh). `--before` (FIXTURE_DIST: the base's build) only logs and
// takes the same moves' strips; `--check` takes none. Strips, each {before,after}:
//   one-1440, one-390       Review to PR checks
//   three-1440, three-390   Building to Landing CI, past Review and PR checks
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { board, centre, look } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before'), check = process.argv.includes('--check');
const tag = before ? 'before' : 'after';
const state = board([['building', 'eng1'], ['building', 'eng2'], ['review', 'eng3'], ['review', 'eng4'], ['review', 'eng5'], ['checks', 'eng6'], ['landing', 'eng7']]);
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });
const servers = [];
const file = `${out}/t833-${tag}.json`;
fs.writeFileSync(file, JSON.stringify(state));

async function open(width, { reduced = false, scale = 0, station = 3, height = width === 390 ? 844 : 900 } = {}) {
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, FIXTURE_STATE: file } });
  servers.push(server);
  const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
  const phone = width === 390;
  const p = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: phone, colorScheme: 'dark', reducedMotion: reduced ? 'reduce' : 'no-preference' });
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  let live;
  await p.routeWebSocket('**/api/live*', socket => { live = socket; socket.connectToServer(); });
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  if (!await p.locator('[data-flow-switch]').count()) await p.getByRole('radio', { name: 'Project' }).click();
  await p.getByRole('tab', { name: 'Flow', exact: true }).click();
  await p.waitForSelector('.flow-map .stop');
  await p.waitForTimeout(3000);
  if (scale) await look(p, station, scale);
  else if (phone) {
    // Building to Landing CI in the middle of the screen: T831 has no page to scroll, there it is swiped
    await p.locator('[data-station="3"] .ring').evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await centre(p, p.locator('[data-station="3"] .ring'));
    await p.waitForTimeout(500);
  }
  return { p, live: () => live, push: (id, stage, who) => fetch(url + '/__fixture/stage', { method: 'POST', body: JSON.stringify({ id, stage: { stage, who, ...(stage === 'checks' && { checks: { state: 'running' } }) } }) }) };
}

/** Reads every copy of these cards on the map in each frame: where it is and how much of it shows. */
const watch = (p, ids) => p.evaluate(ids => {
  const svg = document.querySelector('.flow-map > svg');
  const shown = e => { let o = 1; for (; e && e !== svg; e = e.parentElement) { const s = getComputedStyle(e); o *= s.visibility === 'hidden' ? 0 : +s.opacity; } return o; };
  const world = () => svg.querySelector('g').getScreenCTM().inverse();
  const copy = (kind, host, box, parts) => {
    const b = box.getBoundingClientRect(), at = new DOMPoint(b.x + b.width / 2, b.y + b.height / 2).matrixTransform(world());
    return { kind, x: +at.x.toFixed(1), y: +at.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1), o: +Math.max(...parts.map(shown)).toFixed(3) };
  };
  window.__frames = [];
  window.__watch = true;
  // the frame's own time, the one the board draws by: a late read of a busy page isn't a jump
  const read = now => {
    const cards = {};
    for (const id of ids) {
      const copies = [];
      for (const chip of svg.querySelectorAll(`.stop [data-chip="${id}"], .train [data-chip="${id}"]`)) {
        const host = chip.closest('.lane-chip, .train');
        copies.push(copy('rest', host, chip.querySelector('rect'), [chip, ...(host?.querySelectorAll('.car') ?? [])]));
      }
      for (const g of svg.querySelectorAll(`[data-leaving="${id}"]`)) copies.push(copy('leaving', g, g.querySelector('.ticket rect'), [...g.querySelectorAll('.ticket, .car')]));
      for (const g of svg.querySelectorAll(`[data-moving="${id}"]`)) copies.push(copy('moving', g, g.querySelector('.ticket rect'), [g.querySelector('.ticket')]));
      // the base's boxes: only their number in them
      for (const t of svg.querySelectorAll('.flow-transfers > g > text')) if (t.textContent === id) copies.push(copy('moving', t.parentElement, t.previousElementSibling, [t]));
      cards[id] = copies;
    }
    window.__frames.push({ t: now, cards });
    if (window.__watch) requestAnimationFrame(read);
  };
  read(performance.now());
}, ids);
const stop = async p => {
  const frames = await p.evaluate(() => { window.__watch = false; return window.__frames; });
  return id => frames.map(f => ({ t: f.t, copies: f.cards[id] }));
};
/** One card's move: from the first frame that has a copy on its way to the first after it. */
function measured(frames) {
  const on = frames.filter(f => f.copies.some(c => c.kind !== 'rest'));
  assert.ok(on.length, 'nothing moved');
  const t0 = on[0].t, last = frames.find(f => f.t > on.at(-1).t) ?? on.at(-1);
  const twice = on.filter(f => f.copies.filter(c => c.o > .9).length > 1).length;
  const sums = on.map(f => f.copies.reduce((s, c) => s + c.o, 0));
  const path = on.flatMap(f => f.copies.filter(c => c.kind === 'moving' && c.o > .02).map(c => ({ ...c, t: f.t - t0 })));
  const steps = path.slice(1).map((c, i) => Math.hypot(c.x - path[i].x, c.y - path[i].y) / Math.max(1, (c.t - path[i].t) / 16.7));
  return { on, t0, ms: Math.round(last.t - t0), frames: on.length, twice, most: Math.max(...sums), least: Math.min(...sums), path, step: Math.max(0, ...steps) };
}
const say = (what, m) => console.log(tag, what, JSON.stringify({ ms: m.ms, frames: m.frames, twoFullCopies: m.twice, shown: [+m.least.toFixed(2), +m.most.toFixed(2)], fastest: +m.step.toFixed(1) }));
const trace = (what, m) => fs.writeFileSync(`${out}/${what}-${tag}.log`, m.on.map(f => `${Math.round(f.t - m.t0)} ms  ` + f.copies.map(c => `${c.kind} ${c.x},${c.y} ${c.o}`).join('  |  ')).join('\n') + '\n');
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, not ${b}`);
/** One card on its way: once, whole, and never a jump. */
function whole(what, m, { least = .97 } = {}) {
  assert.equal(m.twice, 0, what + ': two full copies');
  assert.ok(m.most <= 1.03, `${what}: ${m.most} of a card shows`);
  assert.ok(m.least >= least, `${what}: only ${m.least} of the card shows`);
  assert.ok(m.step < 30, `${what}: it jumps ${m.step} units in a frame`);
}

/** The browser's own frames, the nearest to each 300 ms, side by side. */
async function strip(p, name, width, clip, run) {
  const cdp = await p.context().newCDPSession(p), shots = [];
  cdp.on('Page.screencastFrame', f => { shots.push({ at: f.metadata.timestamp * 1000, data: f.data }); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
  const m = await run();
  await cdp.send('Page.stopScreencast');
  if (check) return;
  const t0 = await p.evaluate(t => performance.timeOrigin + t, m.t0);
  const cells = [];
  for (let ms = 0; ms <= m.ms + 299; ms += 300) {
    // what was on the screen then: the last frame drawn by it
    const shot = shots.findLast(s => s.at <= t0 + ms + 8) ?? shots[0];
    cells.push({ ms, data: shot.data });
  }
  const { width: w, height: h } = p.viewportSize(), columns = width === 390 ? 7 : name === 'one' ? 3 : 2;
  const sheet = await browser.newPage({ viewport: { width: columns * (clip.width + 12) + 12, height: 400 } });
  await sheet.setContent(`<body style="margin:12px;background:#000;color:#fff;font:14px sans-serif"><div style="display:grid;grid-template-columns:repeat(${columns},${clip.width}px);gap:12px">${cells.map(c =>
    `<div><div style="padding-bottom:4px">${c.ms} ms</div><div style="position:relative;overflow:hidden;width:${clip.width}px;height:${clip.height}px"><img style="position:absolute;left:${-clip.x}px;top:${-clip.y}px;width:${w}px;height:${h}px" src="data:image/png;base64,${c.data}"></div></div>`).join('')}</div>`);
  await sheet.waitForTimeout(200);
  await sheet.screenshot({ path: `${out}/${name}-${width}-${tag}.png`, fullPage: true });
  await sheet.close();
}
/** The part of the page around these stations. */
const around = (p, stations, pad) => p.evaluate(([stations, [px, py]]) => {
  const b = stations.map(i => document.querySelector(`[data-station="${i}"] .ring`).getBoundingClientRect());
  const x = Math.round(Math.max(0, Math.min(...b.map(r => r.left)) - px)), y = Math.round(Math.max(0, Math.min(...b.map(r => r.top)) - py));
  return { x, y, width: Math.round(Math.min(innerWidth, Math.max(...b.map(r => r.right)) + px)) - x, height: Math.round(Math.min(innerHeight, Math.max(...b.map(r => r.bottom)) + py)) - y };
}, [stations, pad]);

try {
  // both sizes at once, and each size's checks after its strips
  await Promise.all([1440, 390].map(async width => {
    const phone = width === 390;
    for (const [name, id, to, who, stations, hops, wait] of [['one', 'T781', 'checks', 'eng3', [2, 3, 4], 1, 2600], ['three', 'T779', 'landing', 'eng1', [1, 2, 3, 4, 5], 3, 4800]]) {
      // three stations are longer than a phone's screen: a taller one, or its chip rests off the map and is hidden (T802)
      const { p, push } = await open(width, phone && hops > 1 ? { height: 1200 } : {});
      const nodes = await p.evaluate(() => [...document.querySelectorAll('.stop[data-station] .ring')].map(r => [r.x.baseVal.value + r.width.baseVal.value / 2, r.y.baseVal.value + r.height.baseVal.value / 2]));
      await strip(p, name, width, await around(p, phone ? stations.slice(0, -1) : stations, phone ? [70, 150] : [70, 110]), async () => {
        await watch(p, [id]);
        await p.waitForTimeout(200);
        await push(id, to, who);
        await p.waitForTimeout(wait);
        const frames = (await stop(p))(id), m = measured(frames), what = `${name}-${width}`;
        say(what, m);
        trace(what, m);
        if (before) return m;
        whole(what, m);
        // about 1.8 s a hop, the longer way under 4 s in all
        near(m.ms, hops === 1 ? 2060 : 3900, 130, what + ' takes');
        // it stops at each station it passes, on time
        for (let k = 1; k < hops; k++) {
          const at = m.path.reduce((a, c) => Math.abs(c.t - k * 3700 / hops) < Math.abs(a.t - k * 3700 / hops) ? c : a), [x, y] = nodes[stations[k]];
          near(Math.hypot(at.x - x, at.y - y), 0, 6, `${what}: off station ${stations[k]} as hop ${k} ends`);
        }
        // and ends where its chip rests
        const rest = frames.at(-1).copies;
        assert.deepEqual(rest.map(c => [c.kind, c.o]), [['rest', 1]], what);
        near(m.path.at(-1).x, rest[0].x, 1, what + ' ends across');
        near(m.path.at(-1).y, rest[0].y, 1, what + ' ends down');
        return m;
      });
      await p.close();
    }
    if (before) return;

    await Promise.all([
    // Zoomed in the moving chip is the chip at rest: the same size and turn, at both ends
    async () => {
      const { p, push } = await open(width, { scale: 1.8 });
      await watch(p, ['T781']);
      await push('T781', 'checks', 'eng3');
      await p.waitForTimeout(2600);
      const m = measured((await stop(p))('T781')), end = m.on.at(-1).copies;
      whole(`zoomed-${width}`, m, { least: 0 }); // a chip off the visible map is hidden (T802)
      const [a, b] = ['rest', 'moving'].map(k => end.find(c => c.kind === k));
      for (const k of ['x', 'y', 'w', 'h']) near(a[k], b[k], 1.2, `zoomed-${width}: the chips' ${k}`);
      const [l, s] = ['leaving', 'moving'].map(k => m.on[0].copies.find(c => c.kind === k));
      for (const k of ['x', 'y', 'w', 'h']) near(s[k], l[k], 1.2, `zoomed-${width}: the chips' ${k} as it leaves`);
      say(`zoomed-${width}`, m);
      await p.close();
    },
    // Pushes while cards move: a second card, then the first again on its way
    async () => {
      const { p, push } = await open(width, phone ? { height: 1200 } : {});
      await watch(p, ['T781', 'T784']);
      await push('T781', 'checks', 'eng3');
      await p.waitForTimeout(700);
      await push('T784', 'landing', 'eng6');
      await p.waitForTimeout(800); // past PR checks' ring: from a lane's start to the next one's (T834) it is most of the way
      await push('T781', 'landing', 'eng3');
      await p.waitForTimeout(4600);
      const of = await stop(p), again = measured(of('T781')), other = measured(of('T784'));
      whole(`again-${width}`, again, { least: .95 });
      whole(`other-${width}`, other);
      near(other.ms, 2060, 130, 'the second card takes');
      near(again.ms, 1500 + 2060, 200, 'the card that moves again takes'); // one hop from there
      say(`again-${width}`, again);
      say(`other-${width}`, other);
      await p.close();
    },
    // Three at once, in one push: a beat apart
    async () => {
      const { p, live } = await open(width), ids = ['T781', 'T782', 'T783'];
      const s = await p.evaluate(() => fetch('/api/state').then(r => r.json()));
      await watch(p, ids);
      s.at = new Date(Date.now() + 1000).toISOString();
      for (const id of ids) s.progress.stages[id] = { ...s.progress.stages[id], stage: 'checks', checks: { state: 'running' } };
      live().send(JSON.stringify({ type: 'state', state: s }));
      await p.waitForTimeout(3200);
      const of = await stop(p), set = ids.map(id => measured(of(id)));
      set.forEach((m, k) => {
        whole(`many-${width} ${ids[k]}`, m);
        near(m.ms, 2060 + k * 250, 130, `many-${width}: ${ids[k]} arrives`); // each waits as its old chip
        say(`many-${width} ${ids[k]}`, m);
      });
      await p.close();
    },
    // Reduce Motion: out at the one, then in at the other; nothing travels
    async () => {
      const { p, push } = await open(width, { reduced: true });
      await watch(p, ['T781']);
      await push('T781', 'checks', 'eng3');
      await p.waitForTimeout(1200);
      const m = measured((await stop(p))('T781'));
      assert.equal(m.path.length, 0, 'it travels under Reduce Motion');
      assert.equal(m.twice, 0);
      assert.ok(m.on.every(f => f.copies.filter(c => c.o > .02).length <= 1), 'both ends show at once');
      assert.equal(new Set(m.on.flatMap(f => f.copies.map(c => c.kind + Math.round(c.x) + ',' + Math.round(c.y)))).size, 2, 'an end moves');
      near(m.ms, 400, 80, 'the fades take');
      say(`reduced-${width}`, m);
      await p.close();
    },
    ].map(run => run()));
  }));
  if (!before) console.log('T833 checks passed');
} finally {
  await browser.close();
  servers.forEach(s => s.kill());
  fs.rmSync(file, { force: true });
}
