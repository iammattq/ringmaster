#!/usr/bin/env node
// T292: a card the designer has open never vanishes without a word. On the fixture server (fixture-server.mjs), Your
// work's decide open in its dialog is withdrawn by the PM (its pm-log line, as `ringmaster withdraw` writes it), or
// withdrawn and re-posted under a new id. Main's page closes the dialog under the reader; this branch's keeps it open
// and says why, with a way to open the new one. The same script makes the before (main's page) and the after:
//   node e2e/t292-capture.mjs <out> <dist> [before|after]
//   open-<w>-<theme>-<phase>.png        D13 open in its dialog, before anything happens (the same both sides)
//   withdrawn-<w>-<theme>-<phase>.png   D13 withdrawn while open: "The PM took this off: <why>"
//   replaced-<w>-<theme>-<phase>.png    D12 withdrawn and re-posted as D12b while open: "Replaced by D12b: …", Open D12b
//   opened-new-<w>-<theme>.png          after only: Open D12b pressed, the new one in the dialog
// Sizes 1440 x 900 (2x) and 402 x 874 (3x, a phone), light and dark. Checks as PASS/FAIL lines (after only; `before`
// logs NOTE lines); exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t292-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg) }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });
const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 402: { w: 402, h: 874, scale: 3, phone: true } };

const fresh = async ({ size, theme }, act) => {
  const { w, h, scale, phone } = SIZES[size];
  const { srv, base } = await serve();
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, isMobile: !!phone, hasTouch: !!phone, colorScheme: theme, reducedMotion: 'no-preference' });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(e.message));
  try {
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
    await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await p.evaluate(() => document.fonts.ready); await pause(1200);
    if (!phone) await p.mouse.move(w * 0.6, 40);
    const hook = (name, body) => p.evaluate(([u, b]) => fetch(u, { method: 'POST', body: JSON.stringify(b) }), [`${base}__fixture/${name}`, body]);
    await act(p, { hook });
  } finally { await ctx.close(); srv.kill(); }
};
const openItem = async (p, id) => { await p.evaluate(id => dispatchEvent(new CustomEvent('rm-open', { detail: id })), id); await pause(1500); };
/** The open item dialog (the one with the item's actions or its gone note), what it says. */
const dialog = p => p.evaluate(() => {
  const d = [...document.querySelectorAll('[role="dialog"]')].find(x => x.querySelector('[data-option-list], [data-gone]'));
  const g = d?.querySelector('[data-gone]');
  // its answers: a button in the actions that isn't the gone note's (Open <id>)
  const actions = [...(d?.querySelectorAll('[data-dialog-actions] button') ?? [])].some(b => !b.closest('[data-gone]'));
  return d ? { text: d.textContent.replace(/\s+/g, ' ').slice(0, 300), gone: g?.textContent.replace(/\s+/g, ' ') ?? null, actions, pageWide: document.documentElement.scrollWidth > innerWidth } : null;
});

try {
  for (const theme of ['dark', 'light']) {
    for (const size of [1440, 402]) {
      const name = `${size}-${theme}`;
      // withdrawn: D13 open, the PM takes it off
      await fresh({ size, theme }, async (p, { hook }) => {
        await openItem(p, 'D13');
        const before = await dialog(p);
        must(!!before && /Default density/.test(before.text), `${name}: D13 opens in its dialog`, before?.text.slice(0, 80));
        await p.screenshot({ path: `${out}/open-${name}-${phaseArg}.png` });
        await hook('withdraw', { id: 'D13', why: 'the density setting moved to T40, asked there' }); await pause(1500);
        const d = await dialog(p);
        await p.screenshot({ path: `${out}/withdrawn-${name}-${phaseArg}.png` });
        console.log(`withdrawn-${name}: ${JSON.stringify(d)}`);
        must(!!d && /Default density/.test(d.text), `${name}: withdrawn while open, the dialog stays with what was read`);
        must(d?.gone === 'The PM took this off: the density setting moved to T40, asked there', `${name}: it says the PM took it off, with the PM's why`, d?.gone);
        must(!!d && !d.actions && !d.pageWide, `${name}: its answers are gone (nothing to answer), the page never scrolls sideways`, d);
        await p.keyboard.press('Escape'); await pause(700);
        must((await dialog(p)) === null, `${name}: Esc closes it`);
      });
      // replaced: D12 open, withdrawn and re-posted as D12b
      await fresh({ size, theme }, async (p, { hook }) => {
        await openItem(p, 'D12');
        await hook('withdraw', { id: 'D12', why: 're-posted with the dark theme', repost: { id: 'D12b', title: 'Primary button colour, dark theme too', q: 'Primary button colour, dark theme too' } }); await pause(1500);
        const d = await dialog(p);
        await p.screenshot({ path: `${out}/replaced-${name}-${phaseArg}.png` });
        console.log(`replaced-${name}: ${JSON.stringify(d)}`);
        must(!!d && /Primary button colour/.test(d.text), `${name}: re-posted while open, the dialog stays`);
        must(!!d?.gone && /Replaced by D12b: Primary button colour, dark theme too/.test(d.gone), `${name}: it says what replaced it`, d?.gone);
        const btn = p.getByRole('button', { name: 'Open D12b' });
        must(await btn.count() === 1, `${name}: a button opens the new one`);
        if (!after || await btn.count() !== 1) return;
        await btn.click(); await pause(1200);
        const n = await dialog(p);
        await p.screenshot({ path: `${out}/opened-new-${name}.png` });
        must(!!n && /dark theme too/.test(n.text) && !n.gone && n.actions, `${name}: Open D12b shows the new one with its answers`, n?.text.slice(0, 80));
      });
    }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); }
console.log(`t292-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
