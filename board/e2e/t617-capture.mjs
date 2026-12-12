#!/usr/bin/env node
// T617's before and after on the sample preview (pnpm build:sample): Idea renamed Features, and the room between the
// phone's view switch and its pills. At 402×874 (phone, touch) and 1440×900, dark and light:
//   tabs-<w>-<theme>-<side>.png      the view switch (phone) or the bar's tabs (desktop), the Features view's top
//   plus-task / plus-ask-…           the + window on its Task tab and on Ask (Ask's line names where a thread goes)
//   chat-…                           a feature's chat head ("Feature · Q20")
//   new-…                            the chat's New ("New feature")
//   writing-…                        Q3 while it is being made into a feature: the reply box says Writing the feature…
//   made-…                           Q3's answer made into a feature from Your work: "Made into feature T…"
//   todo-…                           that feature's card window: its status reads Feature
//   park-…                           the Park dialog's title and its line
// and into <side>.json: the switch-to-pills gaps (px, CSS) on the phone, and every visible "idea"/"ideas" (the page's
// text, its aria-labels, titles, placeholders and the tab's title) on each screen it went through.
//   node e2e/t617-capture.mjs <dist-sample> <out> <before|after>
// A record for T617's look: it fails only if a screen can't be reached.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [distArg, outArg, side] = process.argv.slice(2);
if (!distArg || !outArg || !side) { console.error('usage: t617-capture.mjs <dist-sample> <out> <before|after>'); process.exit(2); }
const dist = path.resolve(distArg), out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));

/** Every visible "idea" word on the page now: its text, its labels, titles and placeholders, and the tab's title. */
const ideaWords = p => p.evaluate(() => {
  const re = /\bideas?\b/i, hits = [];
  const seen = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && (r.width > 0 || r.height > 0 || s.position === 'absolute'); };
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const t = n.textContent.trim(), el = n.parentElement;
    if (t && re.test(t) && el && !el.closest('script,style,[hidden],[inert]') && seen(el)) hits.push({ in: 'text', at: el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''), words: t.slice(0, 120) });
  }
  for (const a of ['aria-label', 'title', 'placeholder', 'alt']) for (const el of document.querySelectorAll(`[${a}]`)) {
    const v = el.getAttribute(a); if (v && re.test(v) && !el.closest('[hidden],[inert]') && seen(el)) hits.push({ in: a, at: el.tagName.toLowerCase(), words: v.slice(0, 120) });
  }
  if (re.test(document.title)) hits.push({ in: 'document.title', at: 'title', words: document.title });
  return hits;
});

/** The phone's gaps: the switch's bottom to the pills' top, and the pills' bottom to the row's edge (its border). */
const gaps = p => p.evaluate(() => {
  const sw = [...document.querySelectorAll('[data-view-switch] [role="radio"]')].map(e => e.getBoundingClientRect());
  const row = document.querySelector('[data-pills]'), pills = [...document.querySelectorAll('[data-pills] nav button')].map(e => e.getBoundingClientRect());
  if (!sw.length || !row || !pills.length) return null;
  const switchBottom = Math.max(...sw.map(r => r.bottom)), pillTop = Math.min(...pills.map(r => r.top)), pillBottom = Math.max(...pills.map(r => r.bottom));
  const rr = row.getBoundingClientRect(), border = parseFloat(getComputedStyle(row).borderBottomWidth) || 0;
  const tok = v => getComputedStyle(document.querySelector('.rmb') ?? document.documentElement).getPropertyValue(v).trim();
  return { switchBottom: +switchBottom.toFixed(1), pillTop: +pillTop.toFixed(1), pillBottom: +pillBottom.toFixed(1), rowBottom: +rr.bottom.toFixed(1),
    above: +(pillTop - switchBottom).toFixed(1), below: +(rr.bottom - border - pillBottom).toFixed(1),
    tokens: { '3xs': tok('--spacing-3xs'), '2xs': tok('--spacing-2xs'), xs: tok('--spacing-xs'), sm: tok('--spacing-sm'), md: tok('--spacing-md') } };
});

const viewTab = (p, name) => p.locator('[role="tablist"][aria-label="Board"] [role="tab"], [data-view-switch] [role="radio"]').filter({ hasText: new RegExp(`^${name}$`) }).first();
const dialog = p => p.locator('[role="dialog"]:visible').last();
const settle = p => p.waitForFunction(() => { const s = document.querySelector('[data-shape]'); return !s || s.getAttribute('data-view') === s.getAttribute('data-want'); }, null, { timeout: 6000 }).catch(() => {});

const b = await chromium.launch({ executablePath: exe, headless: true });
let failed = 0;
const record = {};
const CONFIGS = [[402, 874, true, 'dark'], [402, 874, true, 'light'], [1440, 900, false, 'dark'], [1440, 900, false, 'light']];
try {
  for (const [w, h, phone, theme] of CONFIGS) {
    const tag = `${w}-${theme}`, words = {};
    record[tag] = { words };
    const shot = async (p, name) => { await pause(400); await p.screenshot({ path: path.join(out, `${name}-${tag}-${side}.png`) }); console.log(`saved ${name}-${tag}-${side}`); };
    const step = async (name, fn) => {
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      try { await fn(p); } catch (e) { failed++; console.log(`FAIL ${name} ${tag}: ${String(e).split('\n')[0]}`); await p.screenshot({ path: path.join(out, `fail-${name}-${tag}-${side}.png`) }).catch(() => {}); }
      await ctx.close();
    };
    const open = async (p, search) => {
      await p.goto(base + `?mode=${theme}${search}`, { waitUntil: 'networkidle' });
      await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {});
      await p.waitForSelector('[data-shape]', { timeout: 15_000 }); await settle(p); await pause(1200);
    };
    const tap = l => (phone ? l.tap() : l.click());

    // (2) the old link: ?tab=idea opens the renamed view; the switch and the pills, the gaps
    await step('tabs', async p => {
      await open(p, '&tab=idea');
      record[tag].tabIdea = { view: await p.getAttribute('[data-shape]', 'data-view'), title: await p.title() };
      if (phone) record[tag].gaps = { features: await gaps(p) };
      words.features = await ideaWords(p);
      await shot(p, 'tabs');
      // Parked and Done open: their rows' quiet lines
      for (const n of ['Parked', 'Done']) { const x = p.locator(`[data-pane="ideas"] button[aria-label="Expand ${n}"]`); if (await x.count()) await tap(x.first()); }
      await pause(500); words.featuresOpen = await ideaWords(p);
      await tap(viewTab(p, 'Project')); await settle(p); await pause(1200);
      if (phone) record[tag].gaps.project = await gaps(p);
      words.project = await ideaWords(p);
      await shot(p, 'project');
    });
    // a feature's chat head, and New
    await step('chat', async p => {
      await open(p, '&tab=idea');
      if (phone) { await tap(p.locator('[data-pills] nav button').filter({ hasText: /^Chat/ }).first()); await pause(900); }
      await p.waitForSelector('[data-pane="chat"]');
      words.chat = await ideaWords(p);
      await shot(p, 'chat');
      if (phone) { await tap(p.locator('[data-pills] nav button').first()); await pause(900); }
      await tap(p.locator('[data-new-idea]').first()); await p.waitForSelector('[data-pane="chat"][data-chat="new"]'); await pause(900);
      words.newChat = await ideaWords(p);
      await shot(p, 'new');
      // the track with no feature picked is New's: Where it is
      if (phone) { await tap(p.locator('[data-pills] nav button').filter({ hasText: /^Where it is/ }).first()); await pause(900); words.trackNone = await ideaWords(p); }
    });
    // the Park dialog
    await step('park', async p => {
      await open(p, '&tab=idea');
      if (phone) { await tap(p.locator('[data-pills] nav button').filter({ hasText: /^Chat/ }).first()); await pause(900); }
      await tap(p.locator('[data-park]').first()); await dialog(p).waitFor(); await pause(700);
      words.park = await ideaWords(p);
      await shot(p, 'park');
    });
    // the + window: Task, then Ask
    await step('plus', async p => {
      await open(p, '');
      await tap(p.getByRole('button', { name: 'Open Add' }).first()); await pause(700);
      if (!(await p.locator('[data-add-tabs]').isVisible().catch(() => false))) { await tap(p.locator('[data-fab-menu] button[aria-label="Add"]').first()); await pause(700); }
      await p.locator('[data-add-tabs]').waitFor();
      words.plusTask = await ideaWords(p);
      await shot(p, 'plus-task');
      await tap(p.locator('[data-add-tabs] [role="radio"]').filter({ hasText: /^Ask$/ }).first()); await pause(600);
      words.plusAsk = await ideaWords(p);
      await shot(p, 'plus-ask');
    });
    // Q3's answer (?questions) made into a feature from Your work: "Made into feature T…"; its card window says Feature
    await step('made', async p => {
      await open(p, '&questions');
      const card = p.locator('[data-stack-card]').filter({ hasText: 'Q3' }).first();
      try { await tap(card); await dialog(p).waitFor({ timeout: 2000 }); } catch { await tap(p.getByRole('button', { name: /show all|all \d+/i }).first()); await pause(500); await tap(card); }
      await dialog(p).waitFor(); await pause(700);
      words.answer = await ideaWords(p);
      await tap(dialog(p).getByRole('button', { name: 'Save for later' })); await pause(500);
      // while the thread is being made into a feature (before the stand-in answer): the reply box says Writing the feature…
      const box = dialog(p).locator('[data-reply-box] textarea, textarea[data-reply-box], textarea[aria-label="Response"]').first();
      await box.scrollIntoViewIfNeeded().catch(() => {}); await pause(300);
      record[tag].writing = await box.getAttribute('placeholder').catch(() => null);
      words.writing = await ideaWords(p);
      await shot(p, 'writing');
      await p.evaluate(() => window.dispatchEvent(new CustomEvent('rm-sample-answer', { detail: { id: 'Q3', text: 'Let a setting be found by any word in its label.' } })));
      await pause(1200);
      const made = p.locator('[data-question-made="idea"]').first(); await made.waitFor({ timeout: 5000 });
      record[tag].made = (await made.innerText()).trim();
      words.made = await ideaWords(p);
      await shot(p, 'made');
      await tap(made.locator('button').first()); await pause(1200);
      await dialog(p).waitFor();
      record[tag].todoHead = (await dialog(p).innerText()).split('\n').slice(0, 4).join(' | ');
      words.todo = await ideaWords(p);
      await shot(p, 'todo');
    });
    // Metrics: no word there either
    await step('metrics', async p => { await open(p, '&tab=metrics'); words.metrics = await ideaWords(p); });
  }
} finally { await b.close(); server.close(); }
fs.writeFileSync(path.join(out, `${side}.json`), JSON.stringify(record, null, 1));
for (const [tag, r] of Object.entries(record)) {
  console.log(`${tag} ${side}: ?tab=idea → ${r.tabIdea?.view} (${r.tabIdea?.title})${r.gaps ? `; gaps Features ${JSON.stringify(r.gaps.features && { above: r.gaps.features.above, below: r.gaps.features.below })} Project ${JSON.stringify(r.gaps.project && { above: r.gaps.project.above, below: r.gaps.project.below })}` : ''}`);
  console.log(`  writing: ${r.writing ?? '-'}; made: ${r.made ?? '-'}; card window: ${r.todoHead ?? '-'}`);
  for (const [screen, hits] of Object.entries(r.words)) console.log(`  ${screen}: ${hits.length ? hits.map(x => `${x.in} "${x.words}"`).join('; ') : 'none'}`);
}
process.exit(failed ? 1 : 0);
