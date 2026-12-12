#!/usr/bin/env node
// T644: Features view's three columns on the desktop (Features list | Chat | Where it is), on the ideas fixture with
// Q712 open by itself (7 messages, Where it is with its Cards rows), at 1920x1080, 1440x900 and 1024x768, dark and light;
// and the phone's Chat column at 402x874, dark (it should not change). The same script before (main) and after.
//   features-<w>-<theme>-<tag>.png   the page from its top, the window's height
//   chat-402-dark-<tag>.png          the phone's Chat column
// and into <tag>.json each pane's width (list, chat, track) and whether a Where it is row is cut (ellipsized).
//   node e2e/t644-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t644-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: exe, headless: true });
let failed = 0;
const record = {};

const toFeatures = async p => {
  if ((await p.getAttribute('[data-shape]', 'data-view')) === 'idea') return;
  await p.locator('[role="tablist"][aria-label="Board"] [role="tab"], [data-view-switch] [role="radio"]').filter({ hasText: /^(Idea|Features)$/ }).first().click();
  await p.waitForSelector('[data-shape][data-view="idea"]'); await pause(1000);
};
const widths = p => p.evaluate(() => {
  const w = s => { const e = [...document.querySelectorAll(s)].find(e => e.getBoundingClientRect().width > 0); return e ? Math.round(e.getBoundingClientRect().width) : null; };
  const rows = [...document.querySelectorAll('[data-pane="track"] *')].filter(e => e.children.length === 0 && e.textContent.trim() && getComputedStyle(e).textOverflow === 'ellipsis');
  return { list: w('[data-pane="ideas"]'), chat: w('[data-pane="chat"]'), track: w('[data-pane="track"]'), idea: document.querySelector('[data-pane="chat"][data-idea]')?.getAttribute('data-idea') ?? null,
    trackCut: rows.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent.trim().slice(0, 60)) };
});

try {
  for (const theme of ['dark', 'light']) for (const [w, h] of [[1920, 1080], [1440, 900], [1024, 768]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, reducedMotion: 'reduce' });
    const p = await ctx.newPage();
    const t = `${w}-${theme}`;
    try {
      await fetch(`${base}__fixture/reset`, { method: 'POST' }).catch(() => {});
      await p.goto(`${base}?mode=${theme}&tab=idea`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await pause(1500);
      await toFeatures(p);
      await p.evaluate(() => window.scrollTo(0, 0)); await pause(500);
      record[t] = await widths(p);
      await p.screenshot({ path: path.join(out, `features-${t}-${tag}.png`) }); console.log(`saved features-${t}-${tag} ${JSON.stringify(record[t])}`);
    } catch (e) { failed++; console.log(`FAIL ${tag} ${t}: ${String(e).split('\n')[0]}`); await p.screenshot({ path: path.join(out, `fail-${t}-${tag}.png`) }).catch(() => {}); }
    await ctx.close();
  }
  // the phone: its Chat column, unchanged
  const ctx = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, colorScheme: 'dark', reducedMotion: 'reduce', isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  try {
    await fetch(`${base}__fixture/reset`, { method: 'POST' }).catch(() => {});
    await p.goto(`${base}?mode=dark&tab=idea`, { waitUntil: 'networkidle' });
    await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await pause(1500);
    await toFeatures(p);
    await p.locator('[data-pills] nav button').filter({ hasText: 'Chat' }).first().click(); await pause(1200);
    await p.evaluate(() => window.scrollTo(0, 0)); await pause(500);
    record['402-dark'] = await widths(p);
    await p.screenshot({ path: path.join(out, `chat-402-dark-${tag}.png`) }); console.log(`saved chat-402-dark-${tag}`);
  } catch (e) { failed++; console.log(`FAIL ${tag} 402: ${String(e).split('\n')[0]}`); await p.screenshot({ path: path.join(out, `fail-402-${tag}.png`) }).catch(() => {}); }
  await ctx.close();
} finally { await b.close(); }
fs.writeFileSync(path.join(out, `${tag}.json`), JSON.stringify(record, null, 1));
process.exit(failed ? 1 : 0);
