#!/usr/bin/env node
// T213: a card's category label on Queued and In progress, and its change from the label's menu. On the fixture server
// (its state.json: T6 feature, T7 polish, T9 fix, T8 none; In progress B3 feature, B8 polish), like for like before
// (main) and after (this branch), at 2x:
//   1440 x 900, light and dark: the board (board-<mode>-1440), the Queued column (queued-<mode>-1440) and In progress
//     (progress-<mode>-1440).
//   402 x 874 (touch), light and dark: the Queued page (queued-<mode>-402) and In progress (progress-<mode>-402).
// After only (no before: the menu is new): T8's label menu open (menu-<mode>-1440, menu-<mode>-402), and the column
// once a category is picked (picked-<mode>-1440, picked-<mode>-402), with checks: each card's label names its category,
// T8's says No category, a pick changes the label, and a press on the label opens no card dialog.
//   node e2e/t213-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t213-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const shot = async (target, name) => { await target.screenshot({ path: `${out}/${name}-${tag}.png` }); results.push(`INFO ${tag}: ${name}-${tag}.png`); };
const check = (what, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${what}${detail ? ` (${detail})` : ''}`);
// the startup page fades out once the first state arrives: frames wait for it to be gone
const ready = async p => { await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }); await p.locator('[data-id="T7"]').first().waitFor({ timeout: 10000 }); await pause(800); };
const reset = () => fetch(base + '__fixture/reset', { method: 'POST' });
const labelOf = (p, id) => p.locator(`[data-id="${id}"] .meta [data-category]`).first();

/** The labels on the column in view, and the change on T8 (after only): `phone` taps, else clicks. */
async function labels(p, at, phone) {
  const want = { T6: 'feature', T7: 'polish', T9: 'fix' };
  for (const [id, c] of Object.entries(want)) {
    const l = labelOf(p, id);
    check(`${at}: ${id}'s label says ${c}`, (await l.count()) > 0 && (await l.getAttribute('data-category')) === c && (await l.innerText()).trim() === c);
  }
  const t8 = labelOf(p, 'T8');
  check(`${at}: T8's label says No category`, (await t8.count()) > 0 && (await t8.innerText()).trim() === 'No category');
  if (phone) await t8.tap(); else await t8.click();
  await pause(500);
  const menu = p.getByRole('menu', { name: 'Category' });
  check(`${at}: the label opens the categories' menu, five rows`, await menu.isVisible() && (await menu.getByRole('menuitemradio').count()) === 5);
  check(`${at}: a press on the label opens no card dialog`, (await p.getByRole('dialog').count()) === 0);
  await shot(p, `menu-${at}`);
  const row = menu.getByRole('menuitemradio', { name: 'research' });
  if (phone) await row.tap(); else await row.click();
  await pause(600);
  check(`${at}: the pick changes T8's label to research`, (await labelOf(p, 'T8').getAttribute('data-category')) === 'research');
  check(`${at}: the pick opens no card dialog`, (await p.getByRole('dialog').count()) === 0);
}

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const mode of ['light', 'dark']) {
    const at = `${mode}-1440`;
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: mode });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
    await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await ready(p);
    const queued = p.getByRole('region', { name: 'Queued', exact: true }), prog = p.getByRole('region', { name: 'In progress', exact: true });
    await shot(p, `board-${at}`);
    await shot(queued, `queued-${at}`);
    await shot(prog, `progress-${at}`);
    if (tag === 'after') {
      for (const [id, c] of Object.entries({ B3: 'feature', B8: 'polish' })) {
        const l = labelOf(p, id);
        check(`${at}: In progress ${id}'s label says ${c}`, (await l.count()) > 0 && (await l.getAttribute('data-category')) === c);
      }
      await labels(p, at, false);
      await shot(queued, `picked-${at}`);
      await reset();
    }
    await ctx.close();
  }
  for (const mode of ['light', 'dark']) {
    const at = `${mode}-402`;
    const ctx = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, colorScheme: mode, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
    await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await ready(p);
    await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(1000);
    await shot(p, `queued-${at}`);
    if (tag === 'after') { await labels(p, at, true); await shot(p, `picked-${at}`); await reset(); await pause(800); }
    await p.getByRole('button', { name: /^In progress/ }).tap(); await pause(1000);
    await shot(p, `progress-${at}`);
    await ctx.close();
  }
} catch (e) {
  errors.push(`${tag}: ${e instanceof Error ? e.stack : e}`);
} finally {
  await b.close();
}
for (const r of results) console.log(r);
for (const e of errors) console.log(`ERROR ${e}`);
process.exit(errors.length || results.some(r => r.startsWith('FAIL')) ? 1 : 0);
