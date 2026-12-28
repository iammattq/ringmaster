// T1083: a report on Ringmaster in plain words, main's page beside this branch's. Run from board/ on the PC (t1083-pc.sh,
// which builds main's board too): node e2e/t1083.mjs <main's dist> [--check: no pictures]
// Pictures (14): {held,summary}-{390,1440}-light, held-390-dark, list-390-light and item-390-light (its For you item), each -before.png and -after.png.
// Checks on this branch's page, at 390, 320 and 1440 in both themes: none of our own words outside Details; at the page's
// end every button, the open Details too, is clear of For you and New; 44 px to touch on the phone; no sideways scroll.
// The reports are made up; /api/feedback is stubbed here, the fixture server has none.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { board } from './flow-lib.mjs';

// --check: no pictures. --after=held,list: those frames alone, from this branch
const only = process.argv.find(a => a.startsWith('--after='))?.slice(8).split(','), pictures = !process.argv.includes('--check'), out = process.env.HEAVY_OUT, file = out + '/t1083-state.json';
const said = "Sundial's PM asked for a change to Ringmaster";
const state = { ...board([['building', 'eng1'], ['review', 'eng5']]), feedback: { held: 2, new: 2 } };
state.queue = { ...state.queue, run: [{ id: 'R-41held', auto: 'feedback', feedback: 'R-41', title: said, what: "Sent Dec 7, 2:05 PM. Your workers can't see it until you've looked. Write what should change, leaving out links, file names, commands and card numbers, and press Make it a task. Or press Dismiss. Its own words are on its page in In-market.", commands: [], options: ['Make it a task', 'Dismiss'] }] };
fs.writeFileSync(file, JSON.stringify(state));
// the same report's item as main's board writes it
const [item] = state.queue.run, mains = { ...state, queue: { ...state.queue, run: [{ ...item, title: 'R-41: held report from sundial', what: 'A request from sundial is held. No member or PM has seen its words or been told why. Read it in Feedback, then choose.', options: ['Release', 'Drop', 'In my words', 'Not a bug'] }] } };
fs.writeFileSync(file + '-main', JSON.stringify(mains));
const ago = hours => new Date(Date.parse(state.recordedAt) - hours * 3600_000).toISOString();
const base = (n, project, kind, hours, over) => ({ id: 'R-' + n, kind, at: ago(hours), project, release: 'v0.56.1', commit: null, held: [], evidence: [], unchecked: 0, says: '',
  who: `${project[0].toUpperCase()}${project.slice(1)}'s PM ${kind === 'bug' ? 'reported a problem with' : 'asked for a change to'} Ringmaster`, ...over });
const HELD = ['task', 'release', 'drop', 'words', 'not-a-bug'], NEW = ['task', 'card', 'discovery', 'words', 'drop', 'not-a-bug'];
// (who and says as core/board/feedback.mjs writes them)
const reports = [
  base(41, 'sundial', 'request', 2, { status: 'held', held: [{ rule: 'repro-writes', field: 'text', words: 'steps that change something' }], says: "Your workers can't see it yet, because the steps it gives would change something if they were followed.", actions: HELD, evidence: [{ kind: 'command', value: 'ringmaster land', where: 'in v0.56.1' }], unchecked: 2 }),
  base(37, 'lantern', 'bug', 26, { status: 'held', held: [{ rule: 'url', field: 'text', words: 'a web address' }], says: "Your workers can't see it yet, because it has a web address in it, which could lead them somewhere unsafe.", actions: HELD }),
  base(40, 'sundial', 'bug', 5, { status: 'new', actions: NEW, evidence: [{ kind: 'command', value: 'ringmaster team auto' }, { kind: 'file', value: 'core/team.mjs', where: 'in v0.56.1' }], unchecked: 1,
    sorted: { kind: 'bug', area: 'board', symptom: 'wrong', command: 'none', clusterKey: 'taken-card', summary: 'A card that was taken still shows as In progress after its member has gone, so it looks as if somebody is working on it.', causeGuess: 'The member’s session ended without a done line.' } }),
  base(39, 'lantern', 'request', 9, { status: 'new', actions: NEW, sorted: { kind: 'request', area: 'landing', symptom: 'missing', command: 'none', clusterKey: 'pause-landing', summary: 'A way to pause the landing queue while a release is being checked by hand.' } }),
];
const words = {
  'R-41': { text: 'When two of our cards touch the same file, the second one should wait for the first by itself. Today our PM works that out by hand each time and gets it wrong about once a week.' },
  'R-37': { text: 'The page at https://example.com/board stays blank after a restart.' },
  'R-40': { text: 'eng3 closed an hour ago but its card still says In progress and the slot reads busy.' },
};

const servers = [];
async function serve(dist, file) {
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_DIST: dist, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' } });
  servers.push(server);
  server.stderr.pipe(process.stderr);
  return String((await once(server.stdout, 'data'))[0]).match(/http:\S+?(?=\/?\s|$)/)[0];
}
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });
let failed = 0;
const check = (where, what, fn) => { try { fn(); } catch (e) { failed++; console.log(`FAIL ${where}: ${what}: ${e.message.split('\n').slice(0, 8).join(' ')}`); } };

async function open(url, width, mode, running = false) {
  const phone = width < 768;
  const p = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, colorScheme: mode, reducedMotion: 'reduce' });
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { failed++; console.log(`FAIL ${width} ${mode}: ${e.message}`); });
  // (a window can't finish closing on a stopped clock)
  if (!running) await p.clock.setFixedTime(new Date(state.recordedAt));
  await p.route(/\/api\/feedback(\?|$)/, r => r.fulfill({ json: { ok: true, reports } }));
  await p.route(/\/api\/feedback-quote\?/, r => { const id = new URL(r.request().url()).searchParams.get('id'); return r.fulfill({ json: { ok: true, id, quote: true, from: 'sundial', words: words[id] } }); });
  await p.goto(`${url}/?mode=${mode}&tab=market`, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await p.waitForSelector('[data-report-row]');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(800);
  return p;
}
const OURS = /\b(sorting|sorter|evidence|cluster|checks?|unchecked|discovery|R-\d+)\b|held\b/i;
const seen = p => p.evaluate(() => { const c = document.querySelector('[data-in-market]').cloneNode(true); c.querySelectorAll('[data-details]').forEach(e => e.remove()); return c.textContent; });
// at the page's end: what in the report another thing (For you, New) covers there, and each one's height
const ends = p => p.evaluate(() => {
  window.scrollTo(0, document.documentElement.scrollHeight);
  return [...document.querySelectorAll('[data-report-actions] button, [data-details] summary')].map(b => { const r = b.getBoundingClientRect(); return { name: b.textContent, h: r.height, clear: r.bottom <= innerHeight && [[r.x + 6, r.y + 6], [r.right - 6, r.y + 6], [r.x + 6, r.bottom - 6], [r.right - 6, r.bottom - 6]].every(([x, y]) => b.contains(document.elementFromPoint(x, y))) }; });
});
const wide = p => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);

try {
  const url = { before: await serve(process.argv[2], file + '-main'), after: await serve('dist', file) };
  await Promise.all(['light', 'dark'].flatMap(mode => [390, 320, 1440].map(async width => {
    const phone = width < 768, height = phone ? 844 : 900, where = `${width} ${mode}`;
    const wanted = name => pictures && (!only || only.includes(name)) && width !== 320 && (mode === 'light' ? !['list', 'item'].includes(name) || phone : name === 'held' && phone);
    for (const side of ['before', 'after']) {
      if (side === 'before' && (only || !['list', 'held', 'summary', 'item'].some(wanted))) continue;
      const p = await open(url[side], width, mode);
      const shot = async name => { await p.mouse.move(0, 0); if (wanted(name)) await p.screenshot({ path: `${out}/${name}-${width}-${mode}-${side}.png` }); };
      const press = async sel => { const at = p.locator(sel).first(); if (phone) await at.tap(); else await at.click(); await p.waitForTimeout(400); };
      await shot('list');
      for (const [name, id] of [['held', 'R-41'], ['summary', 'R-40']]) {
        await press(`[data-report-row="${id}"]`);
        if (side === 'after' && name === 'held') await p.waitForSelector(`blockquote[data-quote="${id}"]`);
        await shot(name);
        if (side === 'after' && phone) {
          const fill = await p.locator('[data-market-back]').evaluate(b => getComputedStyle(b).backgroundColor);
          check(`${where} ${name}`, 'the back button is not filled in', () => assert.equal(fill, 'rgba(0, 0, 0, 0)'));
        }
        if (side === 'after') {
          const text = await seen(p);
          check(`${where} ${name}`, 'none of our own words', () => assert.doesNotMatch(text, OURS));
          // typed, so that Make it a task can be pressed: a disabled button takes no press for the check to find
          if (name === 'held') await p.locator('[data-report-actions] textarea').fill('Queue the second card behind the first when both change one file.');
          for (const opened of [false, true]) {
            if (opened) await press('[data-details] summary');
            const at = await ends(p), over = await wide(p);
            check(`${where} ${name}${opened ? ', Details open' : ''}`, 'clear of For you and New at the end, 44 px, no sideways scroll', () => {
              assert.equal(at.length, 4);
              if (phone) for (const b of at) assert.ok(b.clear && b.h >= 43.5, JSON.stringify(b));
              assert.equal(over, 0);
            });
          }
        }
        if (phone) await press('[data-market-back]');
      }
      if (side === 'before' && wanted('item')) {
        const q = await open(url[side], width, mode, true);
        await q.goto(`${url[side]}/?mode=${mode}&open=R-41held`, { waitUntil: 'networkidle' });
        await q.getByRole('dialog').filter({ hasText: 'held report from sundial' }).waitFor();
        await q.waitForTimeout(800);
        await q.screenshot({ path: `${out}/item-${width}-${mode}-${side}.png` });
        await q.close();
      }
      if (side === 'after') {
        // a summary came in and the box was emptied: the press that leaves the box lands, by a mouse or a finger
        const m = await open(url[side], width, mode, true), sent = [];
        let now = reports;
        await m.unroute(/\/api\/feedback(\?|$)/);
        await m.route(/\/api\/feedback(\?|$)/, r => r.fulfill({ json: { ok: true, reports: now } }));
        await m.route('**/api/action*', r => { const a = r.request().postDataJSON(); if (a?.kind !== 'feedback') return r.fallback(); sent.push(a.act); return r.fulfill({ json: { ok: false, error: 'Not now' } }); });
        const box = m.locator('[data-report-actions] textarea'), emptied = async () => {
          now = reports;
          await m.goto(`${url[side]}/?mode=${mode}&tab=market`, { waitUntil: 'networkidle' });
          await m.locator('[data-report-row="R-41"]').click();
          await box.fill('Queue the second card');
          now = reports.map(r => (r.id === 'R-41' ? { ...r, status: 'new', held: [], says: '', actions: NEW, sorted: reports[2].sorted } : r));
          // the board says something changed, so the page reads the reports again
          await fetch(url[side] + '/__fixture/reset', { method: 'POST' });
          await m.waitForSelector('[data-report] [data-summary]');
          await box.fill('');
        };
        const at = async sel => { const b = await m.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
        for (const act of ['drop', 'more']) {
          await emptied();
          const [x, y] = await at(`[data-act="${act}"]`), stays = [];
          if (phone) await m.touchscreen.tap(x, y);
          else { await m.mouse.move(x, y); await m.mouse.down(); await m.waitForTimeout(150); stays.push(await box.count()); await m.mouse.up(); }
          await m.waitForTimeout(500);
          const rows = await m.locator('[data-more]:visible').count(), gone = await box.count(), acts = sent.splice(0);
          check(`${where} ${act}`, 'the press that leaves an emptied box lands', () => assert.deepEqual([stays, gone, act === 'drop' ? acts : rows > 0], [phone ? [] : [1], 0, act === 'drop' ? ['drop'] : true]));
        }
        await m.close();
        // its item in For you, opened from its link
        const q = await open(url[side], width, mode, true);
        await q.goto(`${url[side]}/?mode=${mode}&open=R-41held`, { waitUntil: 'networkidle' });
        const item = q.getByRole('dialog').filter({ hasText: 'What should change? In your words' });
        await item.waitFor();
        const text = await item.textContent(), task = item.getByRole('button', { name: 'Make it a task' });
        check(`${where} item`, 'none of our own words', () => assert.doesNotMatch(text, OURS));
        if (wanted('item')) { await q.waitForTimeout(800); await q.screenshot({ path: `${out}/item-${width}-${mode}-${side}.png` }); }
        check(`${where} item`, 'headed Report', () => { assert.match(text, /Report/); assert.doesNotMatch(text, /\bRun\b|0 commands|quick task/); });
        const empty = await task.isDisabled();
        await item.locator('textarea').fill('Queue the second card behind the first.');
        const typed = await task.isEnabled();
        check(`${where} item`, 'Make it a task waits for a sentence', () => assert.deepEqual([empty, typed], [true, true]));
        // half written, it is still there on opening again
        await q.waitForTimeout(400);
        if (phone) {
          // a sheet closes pulled down by its top
          const y0 = (await item.boundingBox()).y + 14, c = await q.context().newCDPSession(q);
          const touch = (type, y) => c.send('Input.dispatchTouchEvent', { type, touchPoints: y === null ? [] : [{ x: width / 2, y }] });
          await touch('touchStart', y0); for (let i = 1; i <= 12; i++) { await touch('touchMove', y0 + i * 40); await q.waitForTimeout(16); } await touch('touchEnd', null);
        } else await q.keyboard.press('Escape');
        await item.waitFor({ state: 'hidden' }).catch(e => { throw new Error(`${where} item: it doesn't close`, { cause: e }); });
        await q.reload({ waitUntil: 'networkidle' });
        await q.goto(`${url[side]}/?mode=${mode}&open=R-41held`, { waitUntil: 'networkidle' });
        await item.waitFor();
        const kept = await item.locator('textarea').inputValue();
        check(`${where} item`, 'a half-written sentence is kept', () => assert.equal(kept, 'Queue the second card behind the first.'));
        await item.locator('[data-to-report]').click();
        await item.waitFor({ state: 'hidden' });
        await q.waitForSelector('[data-report="R-41"] blockquote');
        if (phone) {
          await q.locator('[data-market-back]').tap();
          await q.waitForSelector('[data-report-row]');
          const on = await q.evaluate(() => document.activeElement?.dataset.reportRow);
          check(`${where} item`, 'Back from the report it opened goes to its row', () => assert.equal(on, 'R-41'));
        }
        await q.close();
      }
      await p.close();
    }
  })));
} finally {
  await browser.close();
  for (const s of servers) s.kill();
  for (const f of [file, file + '-main']) fs.rmSync(f, { force: true });
}
console.log(failed ? `${failed} failed` : 'all checks pass');
if (failed) process.exitCode = 1;
