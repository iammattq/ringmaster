#!/usr/bin/env node
// T646: an answer's options that start with their action (Task:, Study:) in a question's chat on Features, before (main:
// every option a reply, Make a task apart) and after (the Task: and Study: rows say Make a task / Make a study and make
// the card in one press, the plain one a reply). The state is t646-state.mjs's. The same script before and after:
//   answer-1440-dark-<tag>.png   Idea view at 1440 x 900, Q960 picked, its chat at the answer's options
//   answer-402-light-<tag>.png   the phone (402 x 874), Q960 opened, its chat at the options
//   picked-1440-dark-after.png   after: Q960's Task: row pressed, the thread right after (the row "Writing the task…")
//   made-1440-dark-after.png     after: Q961, whose Task: option made T88 ("Made into task T88")
// After only, PASS or FAIL: the rows' actions, the press sending makeTask with the option, the row then writing.
//   node e2e/t646-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t646-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: exe, headless: true });
const after = tag === 'after';
let failed = 0;
const check = (n, ok) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}`); };

const toIdeaView = async p => {
  if ((await p.getAttribute('[data-shape]', 'data-view')) === 'idea') return;
  await p.locator('[role="tablist"][aria-label="Board"] [role="tab"], [data-view-switch] [role="radio"]').filter({ hasText: /^(Idea|Features?)$/ }).first().click();
  await p.waitForSelector('[data-shape][data-view="idea"]'); await pause(1000);
};
const pill = async (p, title) => { await p.locator('[data-pills] nav button').filter({ hasText: title }).first().click(); await pause(900); };
const save = async (p, name) => { await p.screenshot({ path: path.join(out, `${name}.png`) }); console.log(`saved ${name}`); };
const has = async (p, id) => (await p.locator(`[data-pane="ideas"] [data-id="${id}"]`).count()) > 0;
const pick = async (p, id) => {
  await p.locator(`[data-pane="ideas"] [data-id="${id}"] button.rm-idea-title`).first().click();
  await p.waitForSelector(`[data-pane="chat"][data-idea="${id}"]`); await pause(1500);
};
// the chat scrolled so the answer's first option row sits at the top of its scroll box (the Task: row in view)
const toOptions = async p => {
  await p.evaluate(() => {
    const rows = document.querySelectorAll('[data-pane="chat"] [data-option-row="a"]'), row = rows[rows.length - 1];
    if (!row) return;
    let box = row.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (box) box.scrollTop += row.getBoundingClientRect().top - box.getBoundingClientRect().top - 12;
    else row.scrollIntoView({ block: 'start' });
  });
  await pause(600);
};
const open = async (theme, w, h, phone) => {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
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
const rows = p => p.evaluate(() => [...document.querySelectorAll('[data-pane="chat"] [data-option-row]')].map(r => `${r.getAttribute('data-option-row')}:${r.getAttribute('data-makes') ?? r.getAttribute('data-pick') ?? 'reply'}`).sort().join(' '));

try {
  await frame(`answer-1440-dark-${tag}`, 'dark', 1440, 900, false, async p => {
    await pick(p, 'Q960'); await toOptions(p); await p.mouse.move(4, 896);
    await save(p, `answer-1440-dark-${tag}`);
    if (after) {
      const r = await rows(p);
      check(`Q960's rows: a makes a task, b a reply, c a study (${r})`, r === 'a:task b:reply c:study');
      const label = await p.locator('[data-pane="chat"] [data-option-row="a"] [data-option-makes]').first().textContent().catch(() => '');
      check(`row a's label says Make a task (${label?.trim()})`, /Make a task/.test(label ?? ''));
    }
  });
  await frame(`answer-402-light-${tag}`, 'light', 402, 874, true, async p => {
    await pill(p, 'Features').catch(() => pill(p, 'Ideas'));
    await pick(p, 'Q960'); await toOptions(p);
    await save(p, `answer-402-light-${tag}`);
    if (after) check('the phone never scrolls sideways', !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
  });
  if (after) {
    await frame('picked-1440-dark-after', 'dark', 1440, 900, false, async p => {
      await pick(p, 'Q960'); await toOptions(p);
      const sent = [];
      p.on('request', q => { if (q.url().includes('/api/action') && q.method() === 'POST') sent.push(q.postData()); });
      await p.locator('[data-pane="chat"] [data-option-row="a"] button').first().click(); await pause(1500);
      await toOptions(p); await p.mouse.move(4, 896);
      await save(p, 'picked-1440-dark-after');
      const a = sent.map(x => JSON.parse(x)).find(x => x.makeTask !== undefined);
      check(`the press sent makeTask Q960 with option a (${JSON.stringify(a)})`, a?.makeTask === 'Q960' && /^Task: Rewrite T370/.test(a?.option ?? ''));
      check(`one action for one press (${sent.length})`, sent.length === 1);
      const r = await rows(p);
      check(`row a now writing, not pressable (${r})`, /a:writing/.test(r) && !(await p.locator('[data-pane="chat"] [data-option-row="a"] button:not([disabled])').count()));
      const word = await p.locator('[data-pane="chat"] [data-option-row="a"]').first().textContent();
      check(`row a reads Writing the task (${word?.slice(0, 60)})`, /Writing the task/.test(word ?? ''));
    });
    await frame('made-1440-dark-after', 'dark', 1440, 900, false, async p => {
      if (!(await has(p, 'Q961'))) {
        const chev = p.locator('[data-ideas="done"] .rm-ideas-head button').first();
        if (await chev.count() && await chev.getAttribute('aria-expanded') !== 'true') { await chev.click(); await pause(800); }
      }
      await pick(p, 'Q961'); await toOptions(p); await p.mouse.move(4, 896);
      await save(p, 'made-1440-dark-after');
      const word = await p.locator('[data-pane="chat"] [data-option-row="a"]').first().textContent();
      check(`Q961's row a reads Made into task T88 (${word?.slice(0, 60)})`, /Made into task T88/.test(word ?? ''));
    });
  }
} finally { await b.close(); }
process.exit(failed ? 1 : 0);
