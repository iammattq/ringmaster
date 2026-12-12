#!/usr/bin/env node
// T633: an idea with an unread answer (Q940, t633-state.mjs) among the fixture's Active ideas, in the Ideas list, dark and
// light, at 1440 x 900 (the panes side by side) and 402 x 874 (touch: the phone's Ideas column). The same script before
// (main: no dot) and after (Q940's row has the unread dot); after, one more pair of frames once Q940's chat was opened
// (the dot gone). Not a check: a record for the look.
//   ideas-1440-<theme>-<tag>.png   Idea view as loaded, the page from its top: Q940 opened by itself (firstIdea, T633
//                                  review 1), its chat beside the list, its dot kept (nothing picked or touched)
//   ideas-402-<theme>-<tag>.png    the phone's Ideas column, from the page's top
//   opened-1440-dark-after.png     Q940 picked: its chat open, its row without the dot
//   opened-402-dark-after.png      the phone: Q940 opened (Chat), then back to the Ideas column
//   node e2e/t633-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t633-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const ID = 'Q940';
const b = await chromium.launch({ executablePath: exe, headless: true });
let failed = 0;

const toIdeaView = async p => {
  if ((await p.getAttribute('[data-shape]', 'data-view')) === 'idea') return;
  await p.locator('[role="tablist"][aria-label="Board"] [role="tab"], [data-view-switch] [role="radio"]').filter({ hasText: /^Idea$/ }).first().click();
  await p.waitForSelector('[data-shape][data-view="idea"]'); await pause(1000);
};
const pill = async (p, title) => { await p.locator('[data-pills] nav button').filter({ hasText: title }).first().click(); await pause(900); };
const top = async p => { await p.evaluate(() => window.scrollTo(0, 0)); await pause(400); };
const save = async (p, name) => { await p.screenshot({ path: path.join(out, `${name}.png`), fullPage: true }); console.log(`saved ${name}`); };
const dots = p => p.locator('[data-pane="ideas"] [data-unread]').evaluateAll(els => els.map(e => e.getAttribute('data-id')));

try {
  for (const theme of ['dark', 'light']) for (const [w, h, phone] of [[1440, 900, false], [402, 874, true]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage();
    try {
      await fetch(`${base}__fixture/reset`, { method: 'POST' }).catch(() => {});
      await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await pause(1500);
      await toIdeaView(p);
      if (phone) await pill(p, 'Ideas');
      await top(p);
      console.log(`${tag} ${theme} ${w}: chat on ${await p.getAttribute('[data-pane="chat"][data-idea]', 'data-idea').catch(() => '?')}, dots on ${JSON.stringify(await dots(p))}`);
      await save(p, `ideas-${w}-${theme}-${tag}`);
      if (tag === 'after' && theme === 'dark') {
        await p.locator(`[data-pane="ideas"] [data-id="${ID}"] button.rm-idea-title`).first().click();
        await p.waitForSelector(`[data-pane="chat"][data-idea="${ID}"]`); await pause(1500);
        if (phone) await pill(p, 'Ideas');
        await top(p);
        console.log(`${tag} ${theme} ${w}: opened ${ID}, dots on ${JSON.stringify(await dots(p))}`);
        await save(p, `opened-${w}-${theme}-${tag}`);
      }
    } catch (e) { failed++; console.log(`FAIL ${tag} ${theme} ${w}: ${String(e).split('\n')[0]}`); await p.screenshot({ path: path.join(out, `fail-${theme}-${w}-${tag}.png`) }).catch(() => {}); }
    await ctx.close();
  }
} finally { await b.close(); }
process.exit(failed ? 1 : 0);
