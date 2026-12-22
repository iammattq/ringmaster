#!/usr/bin/env node
// Questions on the board (T49), on the sample preview (pnpm build:sample) with ?questions (e2e/fixture/questions.json:
// one answered question, Q3, and one waiting, Q4). On the PC only (a headless browser):
//   node e2e/questions-check.mjs <branch dist-sample> <out> [<main dist-sample>]
// PASS/FAIL per check at 1440 (mouse) and 402 (touch): the Questions head under Ideas in the same container with its
// no "+" of its own (T259: New question is in the board's add menu); the two cards (Answered, Waiting); the add menu's New
// question opens its form (the menu's width on the phone) and Ask adds a Waiting card; the Answer card in Your work and its dialog (the question, the answer as markdown, Make an
// idea, Archive, Dismiss: T69's Archive replaces Done); Archive takes the card out of Your work and the question into
// the archive (T69's own checks: t69-check.mjs). Captures into <out>: each step, and with main's build,
// the left column dark and light, main's beside this branch's (<out>/compare-<width>-<mode>.png).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { openAdd, isOpen, sendOf } from './add-menu.mjs';
import { show } from './flow-lib.mjs';

const [branchDist, outArg, mainDist] = process.argv.slice(2);
if (!outArg) { console.error('usage: questions-check.mjs <branch dist> <out> [<main dist>]'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
// each on a free port from the OS, so two runs at once don't collide (D282)
const serve = (dist) => new Promise(ok => {
  const s = http.createServer((req, res) => {
    const root = path.resolve(dist), f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  });
  s.listen(0, '127.0.0.1', () => ok(s));
});
const servers = [await serve(branchDist), ...(mainDist ? [await serve(mainDist)] : [])];
const [branch, main] = servers.map(s => `http://127.0.0.1:${s.address().port}/`);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const b = await chromium.launch({ executablePath: exe, headless: true });
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
try {
  for (const [label, w, h, phone] of [['desktop', 1440, 900, false], ['phone', 402, 874, true]]) {
    const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label}: ${n}`);
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    const tap = l => (phone ? l.tap() : l.click());
    const dialog = p.getByRole('dialog');
    await p.goto(branch + '?questions&mode=dark', { waitUntil: 'networkidle' }); await show(p, 'Kanban'); await pause(1400);
    const ideas = phone ? p.getByRole('region', { name: 'Ideas', exact: true }) : p.locator('section.column[aria-label="Ideas"]');
    const qs = ideas.locator('section[aria-label="Questions"]'), head = qs.locator('[data-questions-head]');
    const cards = qs.getByRole('listitem');

    // the head: in the Ideas container, its "+" where Ideas' is (desktop: the column head's; the phone has the pills')
    check('a Questions head sits in the Ideas column\'s container, under its ideas', await head.isVisible() && (await head.innerText()).includes('Questions')
      && await ideas.evaluate(c => { const l = c.querySelector('[role="list"][aria-label="Ideas"]'), q = c.querySelector('[data-questions-head]'); return !!l && !!q && l.getBoundingClientRect().bottom <= q.getBoundingClientRect().top; }));
    // T259: New question left the column for the add menu; the head keeps no + or New button
    check('the Questions head has no + and no New question of its own (T259: the add menu has it)', (await head.getByRole('button', { name: /Ask a question|New question/ }).count()) === 0 && (await qs.locator('[data-new]').count()) === 0);
    if (!phone) {
      const hi = await p.locator('section.column[aria-label="Ideas"] > header h2').boundingBox(), hq = await head.locator('h2').boundingBox();
      check(`its title lines up with Ideas' (x ${Math.round(hi.x)} and ${Math.round(hq.x)})`, Math.abs(hi.x - hq.x) < 1.5);
    }
    const texts = await cards.allInnerTexts();
    check(`two questions, oldest first: Answered, then Waiting (${JSON.stringify(texts.map(t => t.split('\n').pop()))})`, texts.length === 2 && /Q3/.test(texts[0]) && /Answered$/.test(texts[0].trim()) && /Q4/.test(texts[1]) && /Waiting$/.test(texts[1].trim()));
    await head.scrollIntoViewIfNeeded(); await pause(300);
    await qs.screenshot({ path: `${out}/${label}-questions.png` });

    // the Answer card in Your work
    const stackCard = p.locator('[data-stack-card="answer-Q3"]');
    check('the answer is a card in Your work: Answer · Q3, the question, the answer\'s first line', (await stackCard.count()) === 1
      && /Answer · Q3/.test(await stackCard.innerText()) && (await stackCard.innerText()).includes('Why did the search work stall') && (await stackCard.innerText()).includes('eng2 was waiting on the large fixture'));
    // the pile on the phone: bring the answer to the top by tapping through, or open it from its Questions card
    await p.evaluate(() => scrollTo(0, 0)); await pause(300);
    // desktop: the answer is last in the row, so Show all lays the row out whole before it is pressed
    if (!phone) { const all = p.getByRole('button', { name: /^Show all/ }); if (await all.count()) { await all.first().click(); await pause(1200); } }
    await p.getByRole('region', { name: 'Your work' }).first().screenshot({ path: `${out}/${label}-your-work.png` });
    if (phone) await tap(cards.first()); else await tap(stackCard);
    await pause(1300);
    const dtext = (await dialog.count()) ? await dialog.innerText() : '';
    check('a tap opens the answer\'s dialog: Answer · Q3, the question as its title, Make an idea, Archive, Dismiss (T69)', dtext.includes('Q3') && dtext.includes('Why did the search work stall')
      && await dialog.getByRole('button', { name: 'Make an idea' }).isVisible() && await dialog.getByRole('button', { name: 'Archive' }).isVisible() && await dialog.getByRole('button', { name: 'Dismiss' }).isVisible());
    check('the answer reads as markdown: bold, code, a two-item list', (await dialog.locator('.md strong').count()) === 1 && (await dialog.locator('.md code').count()) >= 1 && (await dialog.locator('.md ul > li').count()) === 2);
    await p.screenshot({ path: `${out}/${label}-answer-dialog.png` });
    await tap(dialog.getByRole('button', { name: 'Archive' })); await pause(1300);
    check('Archive closes it and the answer leaves Your work', (await dialog.count()) === 0 && (await stackCard.count()) === 0);
    check('…and the question leaves the list for the archive (T69)', (await qs.locator('[role="list"][aria-label="Questions"] > [role="listitem"]').count()) === 1 && /Archived · 1/.test(await qs.locator('[data-archive]').innerText()));

    // the add menu's New question (T259): its form, the menu's width on the phone; Ask adds a Waiting card
    const form = await openAdd(p, 'question', tap); await pause(500);
    check('New question (the add menu) opens its form, the field focused', (await form.innerText()).includes('New question') && await p.evaluate(() => document.activeElement?.id === 'add-question-text'));
    if (phone) { const r = await p.locator('[data-fab-menu]').boundingBox(); check(`…the menu's width on the phone (${Math.round(r.width)} of ${w} px)`, r.width >= w - 56); }
    await p.screenshot({ path: `${out}/${label}-ask-dialog.png` });
    const ask = sendOf(p, 'question');
    check('Ask waits for a question', await ask.isDisabled());
    await form.getByLabel('Question', { exact: true }).fill('Asked by the check?'); await pause(200);
    await tap(ask); await pause(1300);
    const after = await qs.locator('[role="list"][aria-label="Questions"] > [role="listitem"]').allInnerTexts();
    check(`Ask closes the menu and the question lists last, Waiting (${after.length} questions)`, !(await isOpen(p)) && after.length === 2 && after[1].includes('Asked by the check?') && /Waiting$/.test(after[1].trim()));
    await head.scrollIntoViewIfNeeded(); await pause(300);
    await qs.screenshot({ path: `${out}/${label}-questions-after.png` });
    await ctx.close();
  }
  // D336: the Questions block spaced as the Ideas box is, measured in the DOM (px, CSS pixels) at 1440 and 402: the
  // head to its first card, the last card to the box's end (with questions, and with none), the gap above the head;
  // and main's Ideas box for the end gap. Numbers into <out>/gaps.json and the log; the zoomed shot of both heads.
  {
    const gaps = {};
    for (const [label, w, h, phone] of [['desktop', 1440, 900, false], ['phone', 402, 874, true]]) {
      const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} spacing (D336): ${n}`);
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
      const read = async (url) => {
        await p.goto(url, { waitUntil: 'networkidle' }); await show(p, 'Kanban'); await pause(1400);
        return p.evaluate(() => {
          const col = document.querySelector('section.column[aria-label="Ideas"]') ?? document.querySelector('section[aria-label="Ideas"] > .column');
          const r = el => el.getBoundingClientRect(), round = x => Math.round(x * 10) / 10;
          const ideaCards = [...col.querySelectorAll('[role="list"][aria-label="Ideas"] .card')], head = col.querySelector(':scope > header');
          const qs = col.querySelector('section[data-questions]'), qhead = qs?.querySelector('[data-questions-head]');
          const qitems = qs ? [...qs.querySelectorAll('[role="listitem"] .card')] : [];
          const qlast = qitems.at(-1) ?? qs?.querySelector('p'), qfirst = qitems[0] ?? qs?.querySelector('p');
          const end = r(col).bottom;
          return {
            ideasHeadToCard: head && ideaCards[0] ? round(r(ideaCards[0]).top - r(head).bottom) : null,
            ideasBoxTopToCard: ideaCards[0] ? round(r(ideaCards[0]).top - r(col).top) : null,
            lastIdeaToEnd: !qs && ideaCards.length ? round(end - r(ideaCards.at(-1)).bottom) : null,
            lastIdeaToQuestionsHead: qhead && ideaCards.length ? round(r(qhead).top - r(ideaCards.at(-1)).bottom) : null,
            questionsHeadToCard: qhead && qfirst ? round(r(qfirst).top - r(qhead).bottom) : null,
            lastQuestionToEnd: qlast ? round(end - r(qlast).bottom) : null,
            questionsHeadInset: qhead ? round(r(qhead.querySelector('h2')).left - r(col).left) : null,
            ideasHeadInset: head ? round(r(head.querySelector('h2')).left - r(col).left) : null,
          };
        });
      };
      const g = { branch: await read(branch + '?questions&mode=dark'), empty: await read(branch + '?mode=dark'), ...(main ? { main: await read(main + '?mode=dark') } : {}) };
      gaps[label] = g;
      results.push(`INFO ${label} spacing (D336): ${JSON.stringify(g)}`);
      const near = (a, x) => a !== null && x !== null && Math.abs(a - x) < 1;
      // the head-to-card room: desktop against Ideas' own head; the phone's Ideas has no head in its box (the pill is
      // its head), so against the desktop's
      const room = gaps.desktop.branch.ideasHeadToCard;
      check(`the Questions head to its first card is the Ideas head's to its first (${g.branch.questionsHeadToCard} vs ${room} px)`, near(g.branch.questionsHeadToCard, room));
      check(`…with no questions, to the empty line too (${g.empty.questionsHeadToCard} px)`, near(g.empty.questionsHeadToCard, room));
      if (g.main) {
        check(`the last question to the box's end is main's last idea to its end (${g.branch.lastQuestionToEnd} vs ${g.main.lastIdeaToEnd} px)`, near(g.branch.lastQuestionToEnd, g.main.lastIdeaToEnd));
        check(`…with no questions, the empty line to the end too (${g.empty.lastQuestionToEnd} px)`, near(g.empty.lastQuestionToEnd, g.main.lastIdeaToEnd));
        if (!phone) check(`above the Questions head: the box's end plus its top, as if a box ended and the next began (${g.branch.lastIdeaToQuestionsHead} vs ${g.main.lastIdeaToEnd} + ${g.main.ideasBoxTopToCard - g.main.ideasHeadToCard - 32} px)`,
          near(g.branch.lastIdeaToQuestionsHead, g.main.lastIdeaToEnd + (g.main.ideasBoxTopToCard - g.main.ideasHeadToCard - 32)));
      }
      if (!phone) check(`the two heads' titles line up (${g.branch.ideasHeadInset} and ${g.branch.questionsHeadInset} px)`, near(g.branch.ideasHeadInset, g.branch.questionsHeadInset));
      // zoomed: both heads and their first cards, dark and light
      if (!phone) for (const mode of ['dark', 'light']) {
        await p.goto(branch + `?questions&mode=${mode}`, { waitUntil: 'networkidle' }); await show(p, 'Kanban'); await pause(1400);
        const col = p.locator('section.column[aria-label="Ideas"]'), box = await col.boundingBox();
        await p.setViewportSize({ width: w, height: Math.max(h, Math.ceil(box.y + box.height + 24)) }); await pause(600);
        // from the Ideas head to the Questions head's first card: both heads and the room under each
        const c = await col.boundingBox(), q = await col.locator('section[data-questions] [role="listitem"]').first().boundingBox();
        await p.screenshot({ path: `${out}/heads-zoom-${mode}.png`, clip: { x: c.x, y: c.y, width: c.width, height: Math.ceil(q.y + q.height + 12 - c.y) } });
        await p.setViewportSize({ width: w, height: h });
      }
      await ctx.close();
    }
    fs.writeFileSync(`${out}/gaps.json`, JSON.stringify(gaps, null, 2) + '\n');
  }

  // Your work with an Answer card and the PM's context warning (T47's W-pm-context, its bar) together, laid out whole
  for (const [label, w, h, phone] of [['desktop', 1440, 900, false], ['phone', 402, 874, true]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto(branch + '?questions&context&mode=dark', { waitUntil: 'networkidle' }); await show(p, 'Kanban'); await pause(1400);
    const all = p.getByRole('button', { name: /^Show all/ });
    if (await all.count()) { await all.first().click(); await pause(1200); }
    const both = (await p.locator('[data-stack-card="answer-Q3"]').count()) === 1 && (await p.locator('[data-stack-card="alarm-W-pm-context"]').count()) === 1;
    results.push(`${both ? 'PASS' : 'FAIL'} ${label}: Your work holds the Answer card and the PM's context warning together`);
    const sec = p.getByRole('region', { name: 'Your work' }).first(), r = await sec.boundingBox();
    await p.setViewportSize({ width: w, height: Math.max(h, Math.ceil(r.y + r.height + 24)) }); await pause(600);
    await sec.screenshot({ path: `${out}/${label}-your-work-answer-context.png` });
    await ctx.close();
  }

  // main's left column beside this branch's, dark and light
  if (main) {
    for (const [w, h, phone] of [[1440, 900, false], [402, 874, true]]) {
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      const shot = async (base, mode) => {
        await p.goto(`${base}?questions&mode=${mode}`, { waitUntil: 'networkidle' }); await show(p, 'Kanban'); await pause(1400);
        const col = phone ? p.getByRole('region', { name: 'Ideas', exact: true }) : p.locator('section.column[aria-label="Ideas"]');
        const r = await col.boundingBox();
        await p.setViewportSize({ width: w, height: Math.max(h, Math.ceil(r.y + r.height + 24)) }); await pause(600);
        const img = (await col.screenshot()).toString('base64'), box = await col.boundingBox();
        await p.setViewportSize({ width: w, height: h });
        return { img, width: Math.ceil(box.width), height: Math.ceil(box.height) };
      };
      for (const mode of ['dark', 'light']) {
        const before = await shot(main, mode), now = await shot(branch, mode);
        const sheet = await ctx.newPage();
        await sheet.setViewportSize({ width: before.width + now.width + 40, height: 200 });
        await sheet.setContent(`<body style="margin:0;font:12px system-ui;background:#888;color:#111;display:flex;gap:16px;padding:8px;align-items:flex-start">
          <div><div style="padding:4px 0">main (before)</div><img style="display:block;width:${before.width}px" src="data:image/png;base64,${before.img}"></div>
          <div><div style="padding:4px 0">T49 (after)</div><img style="display:block;width:${now.width}px" src="data:image/png;base64,${now.img}"></div></body>`);
        await sheet.screenshot({ path: `${out}/compare-${w}-${mode}.png`, fullPage: true });
        await sheet.close();
      }
      await ctx.close();
    }
  }
} finally { await b.close(); for (const s of servers) s.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
console.log(results.join('\n'));
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`questions-check: ${results.length - failed} PASS, ${failed} FAIL`);
process.exit(failed ? 1 : 0);
