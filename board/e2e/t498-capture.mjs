#!/usr/bin/env node
// T498: an image on the next task (idea, question) after one was sent with an image. On the fixture server
// (fixture-server.mjs, FIXTURE_DIST: the build to show), at 1440 x 900 (2x, mouse) and 390 x 844 (3x, touch), light,
// for each tab (Task, Idea, Ask) and each route (Add image's picker, a paste, a drop): the + opened, words typed, an
// image added by the picker, sent; the + again, the same tab, words typed, an image added by the route; what the form
// holds is read at once and again after the first send's reply has landed. Twice: with the server answering at once,
// and with its action replies held 2.5 s (a slow board: the designer adds the next image while the first send is still
// on its way). And (round 2) 'lost': the action held 2.5 s, then lost to the network, so the first draft comes back
// into the second (its words above, its image beside); Task by paste only. T498_ROUNDS (comma-separated
// <size>-<server>-<tab>-<route>) runs only those rounds. (Lost, the first is back by the time the next image is read: two.)
//   <size>-<server>-<tab>-<route>-<phase>.png   the second form with its image, once the first send has landed
// PASS or FAIL each (before: NOTE); non-zero on a FAIL or page error (after only).
//   node e2e/t498-capture.mjs <out> <dist> <before|after>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [outArg, distArg, phase] = process.argv.slice(2);
if (!outArg || !distArg || !['before', 'after'].includes(phase)) { console.error('usage: t498-capture.mjs <out> <dist> <before|after>'); process.exit(2); }
const out = path.resolve(outArg), after = phase === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const errors = [];
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (ok || extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const NOW = '2026-01-15T15:30:00.000Z';
const IMAGE = path.join(here, 'fixture', 'screenshot.jpg');
const B64 = fs.readFileSync(IMAGE).toString('base64');
const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 390: { w: 390, h: 844, scale: 3, phone: true } };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const SLOW_MS = 2500;
setTimeout(() => { console.log('FAIL the run passed 12 min'); process.exit(3); }, 12 * 60_000).unref();

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_PULSE_MS: '0', FIXTURE_NOW: NOW }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};

const FIELD = { question: '#add-question-text', task: '#add-task-text', idea: '#add-todo-text' };
const TAB = { question: 'Ask', task: 'Task', idea: 'Idea' };
const VERB = { question: 'Ask', task: 'Queue', idea: 'Save' };

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const size of [1440, 390]) for (const server of ['fast', 'slow', 'lost']) {
    const only = (process.env.T498_ROUNDS ?? '').split(',').filter(Boolean);
    if (only.length && !only.some(r => r.startsWith(`${size}-${server}-`))) continue;
    const { w, h, scale, phone } = SIZES[size];
    const { srv, base } = await serve();
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: 'light' });
    const p = await ctx.newPage();
    p.setDefaultTimeout(5000);
    await p.clock.setFixedTime(new Date(NOW));
    p.on('pageerror', e => errors.push(`${size}-${server}: ${e.message}`));
    if (server === 'slow') await p.route('**/api/action**', async r => { await pause(SLOW_MS); await r.continue(); });
    if (server === 'lost') await p.route('**/api/action**', async r => { await pause(SLOW_MS); await r.abort('internetdisconnected'); });
    const press = async l => { if (phone) await l.first().tap(); else await l.first().click(); await pause(450); };
    const rest = async () => { if (!phone) await p.mouse.move(4, h - 4); await pause(200); };
    const menu = p.locator('[data-fab-menu]').first();
    const form = noun => p.locator(`[data-add-form="${noun}"]`).first();
    const thumbs = noun => form(noun).locator('[data-image-field] img').count();
    const note = noun => form(noun).locator('[data-image-field] [role="alert"]').textContent().catch(() => '');
    const go = async noun => { await press(p.locator('[data-add-tabs]').getByRole('radio', { name: TAB[noun], exact: true })); };
    const open = async () => { await press(p.locator('[data-fab-trigger]')); await pause(700); };
    const send = async noun => { await press(form(noun).getByRole('button', { name: VERB[noun], exact: true })); };
    const isOpen = async () => (await menu.getAttribute('data-open')) === 'true';
    const pick = async noun => {
      const button = form(noun).getByRole('button', { name: /^Add image/ });
      if (await button.isDisabled()) return 'Add image is disabled';
      const chooser = p.waitForEvent('filechooser', { timeout: 3000 }).catch(() => null);
      await (phone ? button.tap() : button.click());
      const fc = await chooser;
      if (!fc) return 'no file picker opened';
      await fc.setFiles(IMAGE);
      return '';
    };
    const paste = async () => p.evaluate(b64 => {
      const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0)), dt = new DataTransfer();
      dt.items.add(new File([bytes], 'pasted.jpg', { type: 'image/jpeg' }));
      (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      return '';
    }, B64);
    const drop = async noun => form(noun).locator('[data-image-field]').evaluate((el, b64) => {
      const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0)), dt = new DataTransfer();
      dt.items.add(new File([bytes], 'dropped.jpg', { type: 'image/jpeg' }));
      for (const type of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
      return '';
    }, B64);
    const ROUTES = { picker: pick, paste: () => paste(), drop };
    try {
      await p.goto(`${base}?mode=light`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await p.evaluate(() => document.fonts.ready); await pause(800);
      for (const noun of ['task', 'idea', 'question']) for (const route of Object.keys(ROUTES)) {
        const at = `${size}-${server}-${TAB[noun].toLowerCase()}-${route}`;
        if (only.length ? !only.includes(at) : server === 'lost' && (noun !== 'task' || route !== 'paste')) continue;
        console.log(`-- ${at}`);
        try {
        // the first: words and an image by the picker, sent
        if (!(await isOpen())) await open();
        await go(noun);
        await p.locator(FIELD[noun]).first().fill(`First ${noun} with a photo (${route})`);
        const first = await pick(noun); await pause(900);
        must(!first && await thumbs(noun) === 1, `${at}: the first ${noun} takes an image by the picker`, [first, await thumbs(noun)]);
        await send(noun);
        // the next: the + again at once, words, an image by the route
        await open();
        if ((await p.locator('[data-add-tabs] [role="radio"][aria-checked="true"]').textContent()) !== TAB[noun]) await go(noun);
        await p.locator(FIELD[noun]).first().fill(`Second ${noun} with a photo (${route})`);
        const why = await ROUTES[route](noun); await pause(900);
        const now = await thumbs(noun);
        must(!why && now === (server === 'lost' ? 2 : 1), `${at}: the next ${noun} takes an image by ${route}`, [why, now, await note(noun)]);
        // the first send's reply lands (slow: 2.5 s after it went)
        await pause(server === 'fast' ? 300 : SLOW_MS); await rest();
        const later = await thumbs(noun), words = await p.locator(FIELD[noun]).first().inputValue();
        if (server === 'lost') must(later === 2 && words === `First ${noun} with a photo (${route})\n\nSecond ${noun} with a photo (${route})`, `${at}: the lost first comes back above the second, both images kept`, [later, words]);
        else must(later === 1 && words.startsWith('Second'), `${at}: …and keeps it, and its words, once the first send has landed`, [later, words]);
        await p.screenshot({ path: `${out}/${size}-${server}-${TAB[noun].toLowerCase()}-${route}-${phase}.png` });
        // clear the second draft for the next round: its images removed, its words emptied
        for (let i = 0; i < 4 && await form(noun).getByRole('button', { name: /^Remove / }).count(); i++) await press(form(noun).getByRole('button', { name: /^Remove / }));
        await p.locator(FIELD[noun]).first().fill('');
        if (await isOpen()) { await p.keyboard.press('Escape'); await pause(600); }
        } catch (e) { must(false, `${at}: the round stopped: ${String(e.message ?? e).split('\n')[0]}`); if (await isOpen().catch(() => false)) { await p.keyboard.press('Escape').catch(() => {}); await pause(600); } }
      }
    } finally { await ctx.close(); srv.kill(); }
  }
} finally { await b.close(); }
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(fails || (after && errors.length) ? 1 : 0);
