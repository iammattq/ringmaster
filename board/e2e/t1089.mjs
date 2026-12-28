// T1089: Queued's caption on the Flow map says who is on its cards, main's page beside this branch's. One made-up project in the
// real case's shape: four taken cards with nobody on them, one the PM names, one a worker with its own name builds, nothing in
// the queue. Each side's stages are its own core's (core/board/progress.mjs). `parts` has a card of every kind, for its five parts.
// Pictures (6) into $HEAVY_OUT: map-{1440,390}-light-{before,after}, map-390-dark-after, parts-390-light-after.png.
// Checks, at 1440, 390 and 320 in both themes, at each zoom from the whole map to a station's: the words, and that they touch no
// chip, ring or other words. Run from board/ on the PC (t1089-pc.sh builds both): node e2e/t1089.mjs <main's tree>
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { board, key, mapUp } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT, base = path.resolve(process.argv[2]), dir = fs.mkdtempSync((process.env.TMPDIR ?? '/tmp') + '/t1089-');
const core = { before: await import(base + '/core/board/progress.mjs'), after: await import('../../core/board/progress.mjs') };
const TAKEN = [['T51', 'Rename a saved hike', 210], ['T52', 'Trail names in both languages', 208], ['T53', 'A quieter arrival sound', 205], ['T54', 'Share a hike as a picture', 200],
  ['T55', 'Sunset time on the hike page', 50], ['T57', 'New signs for closed trails', 35]];
function sample(side, parts) {
  const s = board([]), now = Date.parse(s.recordedAt), ago = m => new Date(now - m * 60000).toISOString();
  s.project.name = 'trailhead';
  s.next = parts ? [{ id: 'T60', text: 'Remind me to log a hike', at: ago(40) }, { id: 'T61', text: 'Import from a GPS watch', at: ago(35), hold: { reason: 'after T60', after: ['T60'], at: ago(34) } },
    { id: 'T62', text: 'Metric and imperial units', at: ago(30), hold: { reason: 'Freeze week', at: ago(29) } }] : [];
  s.queueCards = {};
  s.taken = TAKEN.map(([id, text, m]) => ({ id, text, at: ago(m) }));
  s.progress = core[side].progression({ next: s.next, taken: s.taken, people: [{ who: 'PM', now: 'T55: the times' }], past: [], inbox: {}, queue: { decide: [], look: [] },
    registry: [{ name: 'trail-signs', task: 'tasks/T57-trail-signs.md', tree: '/home/me/trailhead-team/trail-signs', branch: 'feature/t57-trail-signs', started: ago(34) }],
    briefs: Object.fromEntries(TAKEN.map(([id]) => [id, `tasks/${id}-a.md`])), merges: [], now });
  return s;
}

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath }), servers = [];
let failed = 0;
const check = (where, what, fn) => { try { fn(); } catch (e) { failed++; console.log(`FAIL ${where}: ${what}: ${e.message.split('\n').slice(0, 12).join(' ')}`); } };
async function serve(name, side) {
  const file = `${dir}/${name}-${side}.json`, state = sample(side, name === 'parts');
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0', ...(side === 'before' && { FIXTURE_DIST: base + '/board/dist' }) } });
  servers.push(server);
  server.stderr.pipe(process.stderr);
  return { state, url: String((await once(server.stdout, 'data'))[0]).match(/http:\S+?(?=\/?\s|$)/)[0] };
}
/** Queued's caption, its lines, and what they touch: a chip, a ring, or words, as seen now. */
const seen = p => p.evaluate(() => {
  const map = document.querySelector('.flow-map > svg'), box = e => e.getBoundingClientRect();
  const shown = e => { for (; e !== map; e = e.parentElement) { const s = getComputedStyle(e); if (+s.opacity < .05 || s.visibility === 'hidden' || s.display === 'none') return false; } return true; };
  const caption = [...map.querySelectorAll('[data-station="0"] text')].find(t => /nobody on it|taken up|\d ready|\d held/.test(t.textContent));
  if (!caption || !shown(caption)) return { gone: true, hits: [] };
  const lines = [...caption.querySelectorAll('tspan')].map(t => t.textContent), at = [...caption.querySelectorAll('tspan')].map(box), hits = [];
  for (const e of map.querySelectorAll('text, .ticket > rect, .ring')) {
    if (e === caption || !shown(e)) continue;
    const b = box(e);
    if (b.width && at.some(w => b.left < w.right - .5 && b.right > w.left + .5 && b.top < w.bottom - 1 && b.bottom > w.top + 1)) hits.push(e.textContent || e.getAttribute('class') || e.nodeName);
  }
  return { words: caption.textContent, lines, hits, right: Math.max(0, ...at.map(b => b.right)) };
});
const WORDS = { map: ['4 nobody on it · 1 taken up'], parts: ['1 ready · 4 nobody on it', '1 taken up · 1 held · 1 frozen'] };

try {
  const at = { map: { before: await serve('map', 'before'), after: await serve('map', 'after') }, parts: { after: await serve('parts', 'after') } };
  await Promise.all(['light', 'dark'].flatMap(mode => [1440, 390, 320].map(async width => {
    for (const [name, sides] of Object.entries(at)) for (const [side, { state, url }] of Object.entries(sides)) {
      const phone = width < 768, where = `${name} ${width} ${mode} ${side}`, wanted = width !== 320 && (name === 'map' || phone) && (mode === 'light' || (phone && side === 'after' && name === 'map'));
      if (side === 'before' && !wanted) continue;
      const p = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, colorScheme: mode, reducedMotion: 'reduce' });
      p.setDefaultTimeout(10000);
      p.on('pageerror', e => { failed++; console.log(`FAIL ${where}: ${e.message}`); });
      await p.clock.setFixedTime(new Date(state.recordedAt));
      await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
      await p.goto(`${url}/?mode=${mode}&tab=project`, { waitUntil: 'networkidle' });
      await p.waitForSelector('#rm-startup', { state: 'detached' });
      await mapUp(p);
      await p.evaluate(() => document.fonts.ready);
      await p.waitForTimeout(1500);
      if (wanted) await p.screenshot({ path: `${out}/${name}-${width}-${mode}-${side}.png` });
      const names = await p.locator('.flow-map [data-station]').evaluateAll(all => all.slice(0, 2).map(e => [e, ...e.querySelectorAll('[aria-label]')].map(x => x.getAttribute('aria-label')).find(Boolean)));
      console.log(`${where}: ${JSON.stringify(names)}`);
      if (side === 'before') { await p.close(); continue; }
      check(where, "the stops' names say it whole", () => { assert.ok(names[0].includes(WORDS[name].join(' · ')), names[0]); if (name === 'map') assert.doesNotMatch(names.join(' '), /ready/i); });
      for (let zoom = 0; zoom < 8; zoom++) {
        const c = await seen(p);
        if (!zoom) check(where, 'its lines', () => assert.deepEqual(c.lines, WORDS[name]));
        check(`${where} zoom ${zoom}`, 'touches nothing', () => assert.deepEqual(c.hits, []));
        if (c.gone) break;
        await key(p, '+');
        await p.waitForTimeout(500);
      }
      await p.close();
    }
  })));
} finally {
  await browser.close();
  servers.forEach(s => s.kill());
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
