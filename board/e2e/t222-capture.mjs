#!/usr/bin/env node
// T222: Silence only on warnings. On the fixture server (its state.json: D12 a decide, W-eng4 the watchdog's alarm, both
// in Your work), like for like before (main) and after (this branch), at 2x, 1440 x 900 and 402 x 874 (touch), light
// and dark:
//   work-<mode>-<w>     the board as it loads (Your work: the decide's card and the alarm's)
//   decide-<mode>-<w>   D12's dialog, opened as an alert's tap opens it (?open=D12): main has the Silence row, this
//                       branch none
//   alarm-<mode>-<w>    W-eng4's dialog (?open=W-eng4): the Silence row on both
// Checks on the after run: the decide's dialog has no Silence; the alarm's has it, keyed Alarm:W-eng4. The before run
// says what it found (INFO).
//   node e2e/t222-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t222-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const shot = async (p, name) => { await p.screenshot({ path: `${out}/${name}-${tag}.png` }); results.push(`INFO ${tag}: ${name}-${tag}.png`); };
const check = (what, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${what}${detail ? ` (${detail})` : ''}`);
// the startup page fades out once the first state arrives; then Your work is drawn (the debug frame and its ids if not)
const ready = async p => {
  await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 });
  try { await p.locator('section[aria-label="Your work"]').first().waitFor({ state: 'attached', timeout: 10000 }); } catch (e) {
    await p.screenshot({ path: `${out}/debug-${tag}.png` });
    const ids = await p.locator('[data-id]').evaluateAll(els => els.map(e => e.getAttribute('data-id')));
    throw new Error(`no Your work; ids on the page: ${ids.join(' ')}; url ${p.url()}`, { cause: e });
  }
  await pause(800);
};

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [w, h, phone] of [[1440, 900, false], [402, 874, true]]) for (const mode of ['light', 'dark']) {
    const at = `${mode}-${w}`;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: mode, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
    await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await ready(p);
    await shot(p, `work-${at}`);
    for (const [frame, id, key] of [['decide', 'D12', 'Decide:D12'], ['alarm', 'W-eng4', 'Alarm:W-eng4']]) {
      await p.goto(base + `?mode=${mode}&open=${id}`, { waitUntil: 'networkidle' }); await ready(p);
      const dialog = p.getByRole('dialog').last();
      await dialog.waitFor({ timeout: 10000 }); await pause(1000);
      const rows = await dialog.locator('[data-silence]').count(), keyed = await dialog.locator(`[data-silence="${key}"]`).count();
      if (tag === 'before') results.push(`INFO before: ${at}: ${frame}'s dialog has ${rows} Silence row(s)`);
      else if (frame === 'decide') check(`${at}: D12's dialog has no Silence`, rows === 0, `${rows} found`);
      else check(`${at}: W-eng4's dialog has its Silence, keyed ${key}`, keyed === 1, `${keyed} found`);
      await shot(p, `${frame}-${at}`);
    }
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
