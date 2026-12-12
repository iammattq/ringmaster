#!/usr/bin/env node
// T632: an idea whose cards are done (Q930, t632-state.mjs: like the real case, Q730) in the Ideas list, its chat and
// Where it is, dark, at 1440 x 900 (the three panes side by side) and 402 x 874 (touch: each column by its pill). The
// same script before (main: Active, Talking) and after (Done, its composer kept). Not a check: a record for the look.
//   ideas-1440-<tag>.png   Idea view, Q930 picked, Done opened: the list, the chat and Where it is (the whole page)
//   ideas-402-<tag>.png    the phone's Ideas column, Done opened (the whole page, from its top)
//   chat-402-<tag>.png     the phone's Chat column (Q930's composer, or none)
//   where-402-<tag>.png    the phone's Where it is column
//   node e2e/t632-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t632-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const ID = 'Q930';
const b = await chromium.launch({ executablePath: exe, headless: true });
let failed = 0;

const toIdeaView = async p => {
  if ((await p.getAttribute('[data-shape]', 'data-view')) === 'idea') return;
  await p.locator('[role="tablist"][aria-label="Board"] [role="tab"], [data-view-switch] [role="radio"]').filter({ hasText: /^Idea$/ }).first().click();
  await p.waitForSelector('[data-shape][data-view="idea"]'); await pause(1000);
};
const openDone = async p => { const x = p.locator('[data-pane="ideas"] button[aria-label="Expand Done"]'); if (await x.count()) { await x.first().click(); await pause(500); } };
const pill = async (p, title) => { await p.locator('[data-pills] nav button').filter({ hasText: title }).first().click(); await pause(900);
  await p.evaluate(() => { const strip = document.querySelector('[data-strip]'), pills = document.querySelector('[data-pills]');
    if (strip && pills) window.scrollTo({ top: Math.max(0, strip.getBoundingClientRect().top + window.scrollY - (parseFloat(getComputedStyle(pills).top) || 0) - pills.offsetHeight), behavior: 'instant' }); });
  await pause(400); };
const shot = async (p, name) => { await p.screenshot({ path: path.join(out, `${name}-${tag}.png`) }); console.log(`saved ${name}-${tag}`); };

try {
  for (const [w, h, phone] of [[1440, 900, false], [402, 874, true]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: 'dark', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage();
    try {
      await p.goto(`${base}?mode=dark`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await pause(1500);
      await toIdeaView(p);
      await openDone(p);
      const row = p.locator(`[data-pane="ideas"] [data-id="${ID}"]`).first();
      console.log(`${tag} ${w}: ${ID}'s row is ${await row.getAttribute('data-state')}`);
      await row.locator('button').first().click(); await p.waitForSelector(`[data-pane="chat"][data-idea="${ID}"]`); await pause(1200);
      const composer = await p.locator(`[data-chat-composer] textarea`).count(), rest = await p.locator('[data-chat-rest]').count();
      console.log(`${tag} ${w}: composer ${composer}, bar ${rest ? await p.locator('[data-chat-rest]').first().innerText() : 'none'}`);
      // the whole page, so both rows (Active before, Done after) are in the same frame, wherever the click scrolled it
      if (!phone) { await p.evaluate(() => window.scrollTo(0, 0)); await pause(300); await p.screenshot({ path: path.join(out, `ideas-1440-${tag}.png`), fullPage: true }); console.log(`saved ideas-1440-${tag}`); }
      else {
        // the whole column from the page's top, so before and after share one scroll wherever the row is
        await pill(p, 'Ideas'); await openDone(p); await p.evaluate(() => window.scrollTo(0, 0)); await pause(400);
        await p.screenshot({ path: path.join(out, `ideas-402-${tag}.png`), fullPage: true }); console.log(`saved ideas-402-${tag}`);
        await pill(p, 'Chat'); await shot(p, 'chat-402');
        await pill(p, 'Where it is'); await shot(p, 'where-402');
      }
    } catch (e) { failed++; console.log(`FAIL ${tag} ${w}: ${String(e).split('\n')[0]}`); await p.screenshot({ path: path.join(out, `fail-${w}-${tag}.png`) }).catch(() => {}); }
    await ctx.close();
  }
} finally { await b.close(); }
process.exit(failed ? 1 : 0);
