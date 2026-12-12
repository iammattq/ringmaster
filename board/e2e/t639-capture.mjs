#!/usr/bin/env node
// T639: a question the designer asked in Ask (Q950, t639-state.mjs) as a feature in Active, and an older one (Q930) in
// Done. The same script before (main: neither question is on Features) and after. Not a check: a record for the look.
//   features-1440-dark-<tag>.png  Idea view at 1440 x 900; after: Q950 picked, its chat open (question, answer, the
//                                 composer with Make a task and Start a job); before: the page as it opens
//   features-402-light-<tag>.png  the phone's Features column (402 x 874), from the page's top
//   chat-402-light-after.png      the phone: Q950 opened, its Chat column
//   done-1440-dark-<tag>.png      1440 dark, Done opened; after: Q930 picked, its chat read only ("Done: asked before …")
//   node e2e/t639-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t639-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: exe, headless: true });
let failed = 0;

const toIdeaView = async p => {
  if ((await p.getAttribute('[data-shape]', 'data-view')) === 'idea') return;
  await p.locator('[role="tablist"][aria-label="Board"] [role="tab"], [data-view-switch] [role="radio"]').filter({ hasText: /^(Idea|Features?)$/ }).first().click();
  await p.waitForSelector('[data-shape][data-view="idea"]'); await pause(1000);
};
const pill = async (p, title) => { await p.locator('[data-pills] nav button').filter({ hasText: title }).first().click(); await pause(900); };
const top = async p => { await p.evaluate(() => window.scrollTo(0, 0)); await pause(400); };
const save = async (p, name) => { await p.screenshot({ path: path.join(out, `${name}.png`), fullPage: true }); console.log(`saved ${name}`); };
const has = async (p, id) => (await p.locator(`[data-pane="ideas"] [data-id="${id}"]`).count()) > 0;
const pick = async (p, id) => {
  await p.locator(`[data-pane="ideas"] [data-id="${id}"] button.rm-idea-title`).first().click();
  await p.waitForSelector(`[data-pane="chat"][data-idea="${id}"]`); await pause(1500);
};
const open = async (theme, w, h, phone) => {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  const p = await ctx.newPage();
  await fetch(`${base}__fixture/reset`, { method: 'POST' }).catch(() => {});
  await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
  await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
  await pause(1500);
  await toIdeaView(p);
  return { ctx, p };
};
const frame = async (name, theme, w, h, phone, go) => {
  const { ctx, p } = await open(theme, w, h, phone);
  try { await go(p); } catch (e) { failed++; console.log(`FAIL ${name}: ${String(e).split('\n')[0]}`); await p.screenshot({ path: path.join(out, `fail-${name}.png`) }).catch(() => {}); }
  await ctx.close();
};

try {
  await frame(`features-1440-dark-${tag}`, 'dark', 1440, 900, false, async p => {
    if (await has(p, 'Q950')) await pick(p, 'Q950');
    await top(p);
    console.log(`${tag} 1440: Q950 ${await has(p, 'Q950') ? 'listed' : 'not listed'}, chat on ${await p.getAttribute('[data-pane="chat"][data-idea]', 'data-idea').catch(() => '?')}`);
    await save(p, `features-1440-dark-${tag}`);
  });
  await frame(`features-402-light-${tag}`, 'light', 402, 874, true, async p => {
    await pill(p, 'Ideas').catch(() => pill(p, 'Features'));
    await top(p);
    await save(p, `features-402-light-${tag}`);
    if (tag === 'after') {
      await pick(p, 'Q950');
      await save(p, 'chat-402-light-after');
    }
  });
  await frame(`done-1440-dark-${tag}`, 'dark', 1440, 900, false, async p => {
    const chev = p.locator('[data-ideas="done"] .rm-ideas-head button').first();
    if (await chev.getAttribute('aria-expanded') !== 'true') { await chev.click(); await pause(800); }
    if (await has(p, 'Q930')) await pick(p, 'Q930');
    await top(p);
    console.log(`${tag} done: Q930 ${await has(p, 'Q930') ? 'listed' : 'not listed'}`);
    await save(p, `done-1440-dark-${tag}`);
  });
} finally { await b.close(); }
process.exit(failed ? 1 : 0);
