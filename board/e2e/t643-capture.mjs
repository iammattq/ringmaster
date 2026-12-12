#!/usr/bin/env node
// T643: the + window's Feature tab. On the fixture server (fixture-server.mjs, FIXTURE_DIST: the build to show), the
// new shape's sample board (?fixture=ideas), opened on Project view, at 1440 x 900 (mouse) and 402 x 874 (touch), dark
// and light, the clock pinned:
//   plus-<w>-<theme>-<side>.png   the + window open: before (main) on Task, the tab it opens on; after on Feature
// after only, dark:
//   sent-<w>-dark-after.png       right after a Feature send: Features view, the new feature's chat open (the phone's
//                                 Chat column), its first message the words sent
// After only, PASS or FAIL each check (the tabs, none clipped at 402, the send's chat); non-zero on a FAIL or page error.
//   node e2e/t643-capture.mjs <out> <dist> <before|after>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [outArg, distArg, side] = process.argv.slice(2);
if (!outArg || !distArg || !['before', 'after'].includes(side)) { console.error('usage: t643-capture.mjs <out> <dist> <before|after>'); process.exit(2); }
const out = path.resolve(outArg), after = side === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const errors = [];
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (ok || extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const NOW = '2026-01-15T15:30:00.000Z';
const WORDS = 'A dark mode for the metrics page, so the charts read at night';
const SIZES = [[1440, 900, false], [402, 874, true]];

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_PULSE_MS: '0', FIXTURE_NOW: NOW }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const theme of ['dark', 'light']) for (const [w, h, phone] of SIZES) {
    const at = `${w}-${theme}`;
    const { srv, base } = await serve();
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage();
    await p.clock.setFixedTime(new Date(NOW));
    p.on('pageerror', e => errors.push(`${at}: ${e.message}`));
    const shot = name => p.screenshot({ path: `${out}/${name}-${at}-${side}.png` }).then(() => console.log(`saved ${name}-${at}-${side}`));
    const press = async l => { if (phone) await l.first().tap(); else await l.first().click(); await pause(500); };
    try {
      await p.goto(`${base}?fixture=ideas&mode=${theme}`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await p.waitForSelector('[data-shape]'); await pause(1200);
      await press(p.locator('[data-fab-trigger]'));
      await pause(600);
      const tabs = await p.locator('[data-add-tabs] [role=radio]').allTextContents();
      if (after) {
        must(tabs.join(' · ') === 'Feature · Task · Ask', `${at}: the tabs are Feature · Task · Ask`, tabs);
        await press(p.locator('[data-add-tabs]').getByRole('radio', { name: 'Feature', exact: true }));
        // no tab's label clipped, and the row inside the panel
        const fit = await p.evaluate(() => {
          const row = document.querySelector('[data-add-tabs]'), panel = document.querySelector('[data-add-panel]');
          const r = row.getBoundingClientRect(), q = panel.getBoundingClientRect();
          return { labels: [...row.querySelectorAll('[role=radio]')].every(e => e.scrollWidth <= e.clientWidth + 1), inside: r.left >= q.left - 1 && r.right <= q.right + 1 };
        });
        must(fit.labels && fit.inside, `${at}: the three tabs fit, none clipped`, fit);
        const note = await p.locator('[data-add-form="feature"]').textContent();
        must(note.includes('It starts a chat with the PM about a possible feature, in Features.'), `${at}: Feature's line under the box`);
        must(await p.locator('[data-add-form="feature"] [data-task-pick-trigger]').count() === 0, `${at}: no model pick on Feature`);
      }
      await p.mouse.move(4, h - 4).catch(() => {});
      await shot('plus');
      if (after && theme === 'dark') {
        await p.locator('#add-feature-text').fill(WORDS);
        await press(p.locator('[data-add-form="feature"] button[aria-label="Send"]'));
        const opened = await p.waitForFunction(words => {
          const s = document.querySelector('[data-shape]'), chat = [...document.querySelectorAll(`[data-pane="chat"][data-chat]`)].find(c => c.getBoundingClientRect().width > 0);
          return s?.getAttribute('data-view') === 'idea' && chat && chat.getAttribute('data-chat') !== 'new' && chat.textContent.includes(words) ? chat.getAttribute('data-idea') : null;
        }, WORDS, { timeout: 8000 }).then(x => x.jsonValue()).catch(() => null);
        if (!opened) console.log(`${at}: read`, JSON.stringify(await p.evaluate(() => ({ view: document.querySelector('[data-shape]')?.getAttribute('data-view'),
          chats: [...document.querySelectorAll('[data-pane="chat"]')].map(c => ({ w: Math.round(c.getBoundingClientRect().width), chat: c.getAttribute('data-chat'), idea: c.getAttribute('data-idea'), text: c.textContent.slice(0, 80) })) }))));
        must(!!opened, `${at}: after the send, Features view shows the new feature's chat`, opened);
        if (phone) {
          const inView = await p.evaluate(() => { const c = [...document.querySelectorAll('[data-pane="chat"]')].find(e => e.getBoundingClientRect().width > 0); const r = c?.getBoundingClientRect(); return !!r && r.left >= -1 && r.right <= innerWidth + 1; });
          must(inView, `${at}: the phone is on the Chat column`);
        } else {
          const row = await p.evaluate(id => document.querySelector(`[data-pane="ideas"] [data-id="${id}"]`)?.getAttribute('aria-current') ?? document.querySelector(`[data-pane="ideas"] [data-id="${id}"]`)?.className ?? null, opened);
          console.log(`${at}: the list's row for ${opened}: ${row}`);
        }
        await pause(800);
        await shot('sent');
      }
    } catch (e) { fails++; console.log(`FAIL ${at}: ${String(e).split('\n')[0]}`); await p.screenshot({ path: `${out}/fail-${at}-${side}.png` }).catch(() => {}); }
    await ctx.close();
    srv.kill(); await new Promise(r => srv.once('exit', r)).catch(() => {});
  }
} finally { await b.close(); }
for (const e of errors) { console.log('page error: ' + e); if (after) fails++; }
console.log(`t643-capture ${side}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
