// T948: Knowledge's documents in their domains' containers. Run from board/ on the PC (t948-pc.sh, which builds main's board
// and this one). The documents are the projects' own, so they aren't in the repo: $HEAVY_OUT/data.json, made on the laptop
// from core's readDocs, `{ <set>: { name, domains, documents, opens } }`, sets `tool` and `game`.
//   node e2e/t948.mjs <dist> before|after [frame,…]      <frame>-<width>-<mode>-{before,after}.png
//   closed   as the tab opens the first time          open    one container open, by its head
//   filled   closed, a stand-in document in every domain with none: the whole set of colours, not real documents
//   hidden   closed, the domains with no document left out      reading   a document open beside them, by its card
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const [dist, side, frames] = process.argv.slice(2), out = process.env.HEAVY_OUT, only = frames?.split(','), before = side === 'before';
const sets = JSON.parse(fs.readFileSync(`${out}/data.json`, 'utf8')), pause = ms => new Promise(r => setTimeout(r, ms));
const both = (frame, widths = [1440, 390], modes = ['light', 'dark']) => widths.flatMap(w => modes.map(m => [frame, w, m]));
const SHOTS = [...both('game-closed'), ...both('tool-closed', [1440], ['light']),
  ...(before ? [] : [...both('game-open'), ...both('tool-open', [1440, 390], ['dark']), ...both('game-hidden'), ...both('tool-hidden', [1440], ['light']), ...both('game-reading', [1440], ['light']), ...both('game-filled', [1440], ['dark']), ...both('tool-filled', [1440], ['light'])])];

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath }), tmp = fs.mkdtempSync('/tmp/t948-'), servers = [];
/** The board on a set's project: the fixture's state under its name. */
async function serve(name) {
  const state = JSON.parse(fs.readFileSync('e2e/fixture/ideas.json', 'utf8')), file = `${tmp}/${name}.json`;
  state.project.name = state.projects[0].name = name;
  fs.writeFileSync(file, JSON.stringify(state));
  const s = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_DIST: dist, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(s);
  return { url: String((await once(s.stdout, 'data'))[0]).match(/http:\S+/)[0], at: state.recordedAt };
}
async function shot([frame, width, mode], boards) {
  const name = `${frame}-${width}-${mode}`, [key, what] = frame.split('-'), set = sets[key], phone = width < 500, { url, at } = boards[key];
  if (only && !only.some(o => name.startsWith(o))) return;
  const domains = what === 'hidden' ? set.domains.filter(d => set.documents.some(x => x.domain === d.key)) : set.domains;
  const documents = [...set.documents, ...(what === 'filled' ? domains.filter(d => !set.documents.some(x => x.domain === d.key)).map(d => ({ ...set.documents[0], slug: 'stand-in-' + d.key, domain: d.key })) : [])];
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  try {
    const p = await ctx.newPage(), press = async l => { await (phone ? l.tap() : l.click()); await pause(700); };
    p.setDefaultTimeout(8000);
    p.on('pageerror', e => { console.error('page error', name, e.message); process.exitCode = 1; });
    await p.route('**/api/knowledge-docs*', r => r.fulfill({ json: { ok: true, domains, documents } }));
    await p.clock.setFixedTime(new Date(at));
    await p.goto(`${url}/?mode=${mode}&tab=knowledge`, { waitUntil: 'load' });
    await p.evaluate(() => document.fonts.ready);
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await p.locator(before ? '[data-doc-row]' : '[data-domain]').first().waitFor();
    await pause(900);
    if (!before) {
      assert.equal(await p.locator('[data-domain]').count(), domains.length);
      assert.equal(await p.locator('[data-domain-head][aria-expanded=true]').count(), 0, 'all closed at first');
      if (what === 'open' || what === 'reading') await press(p.locator(`[data-domain=${set.opens}] [data-domain-head]`));
      if (what === 'open') assert.equal(await p.locator(`[data-domain=${set.opens}] [data-doc-row]`).count(), set.documents.filter(d => d.domain === set.opens).length);
      if (what === 'reading') { await press(p.locator(`[data-domain=${set.opens}] [data-opens]`).first()); await p.locator('[data-doc-reader]').waitFor(); }
      const m = await p.evaluate(() => ({ wide: document.documentElement.scrollWidth, view: innerWidth, heads: [...document.querySelectorAll('.rm-domain-head')].map(h => Math.round(h.getBoundingClientRect().height)),
        list: (l => [l.clientHeight, l.scrollHeight])(document.querySelector('.rm-domains')), dark: document.documentElement.classList.contains('dark') }));
      console.log(name, JSON.stringify(m));
      assert.ok(m.wide <= m.view, 'nothing runs off the side');
      assert.ok(Math.min(...m.heads) >= 44, 'a head is 44px or more');
      assert.equal(m.dark, mode === 'dark');
    }
    // the pointer off the heads, so none is drawn hovered
    if (!phone) { await p.mouse.move(width - 5, 895); await pause(200); }
    await p.screenshot({ path: `${out}/${name}-${side}.png`, animations: 'disabled', caret: 'hide' });
  } finally { await ctx.close(); }
}
try {
  const boards = {};
  for (const [key, s] of Object.entries(sets)) boards[key] = await serve(s.name);
  const left = [...SHOTS];
  await Promise.all(Array.from({ length: 4 }, async () => { for (let x; (x = left.shift());) try { await shot(x, boards); } catch (e) { process.exitCode = 1; console.error('FAILED', side, x.join('-'), e.message.split('\n').slice(0, 6).join(' | ')); } }));
} finally { await browser.close(); servers.forEach(s => s.kill()); fs.rmSync(tmp, { recursive: true, force: true }); }
