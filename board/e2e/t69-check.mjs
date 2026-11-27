#!/usr/bin/env node
// T69's checks: an answered question's dialog stays on screen (the answer scrolls inside, the header and the actions
// stay), Markdown tables render as tables, and Make an idea, Archive and Dismiss; the Archived · n link and list. On the
// sample preview with ?questions=t69 (e2e/fixture/questions-t69.json: Q67's long answer with a table, Q3's short one,
// Q68 waiting, Q1 and Q2 archived, Q1 made into idea T90), at 1440×900 (mouse) and 402×874 (touch), dark and light.
// Shots into <out>/<width>-<mode>-*.png; PASS/FAIL per check into <out>/results.txt; exits non-zero on a FAIL or a page
// error. Run by t69-pc.sh on the PC (browsers never run on the laptop).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't69-out');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [label, w, h, phone] of [['1440', 1440, 900, false], ['402', 402, 874, true]]) {
    for (const mode of ['dark', 'light']) {
      const tag = `${label}-${mode}`;
      const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}`);
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      const tap = l => (phone ? l.tap() : l.click());
      const dialog = p.getByRole('dialog');
      await p.goto(base + `?questions=t69&mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1400);
      const qs = p.locator('section[aria-label="Questions"]').first();
      const list = qs.locator('[role="list"][aria-label="Questions"] > [role="listitem"]');
      const card = id => list.filter({ hasText: id }).first();
      /** Where the dialog's parts sit, in CSS px: each box's top and bottom, and the answer area's scroll. */
      const layout = () => dialog.evaluate(d => {
        const r = e => { const b = e?.getBoundingClientRect(); return b ? { top: Math.round(b.top), bottom: Math.round(b.bottom) } : null; };
        const s = d.querySelector('[data-answer-scroll]'), acts = d.querySelector('[data-question-actions]');
        return { dialog: r(d), close: r(d.querySelector('button[aria-label="Close"]')), scroll: r(s), actions: r(acts), box: r(d.querySelector('textarea')),
          scrollH: s?.scrollHeight ?? 0, clientH: s?.clientHeight ?? 0, vh: innerHeight, pageX: document.documentElement.scrollWidth - innerWidth };
      });
      const onScreen = (l, part) => !!l[part] && l[part].top >= 0 && l[part].bottom <= l.vh;

      // 1. Q67's long answer: the dialog holds to the screen, the answer scrolls inside, the actions stay
      await qs.scrollIntoViewIfNeeded(); await tap(card('Q67')); await pause(1300);
      let l = await layout();
      const first = await p.evaluate(() => { const a = document.activeElement; return a?.getAttribute('role') === 'dialog' ? 'the dialog' : `${a?.tagName} ${a?.textContent?.slice(0, 20)}`; });
      check(`the dialog takes the first focus, not a button (${first}); no action shows a focus ring`, first === 'the dialog'
        && await dialog.locator('[data-question-actions] button').evaluateAll(bs => bs.every(b => !b.matches(':focus-visible'))));
      check(`Q67's dialog fits the screen (${l.dialog?.top}–${l.dialog?.bottom} of ${l.vh} px)`, onScreen(l, 'dialog'));
      check(`…its answer scrolls inside (${l.scrollH} px in ${l.clientH})`, l.scrollH > l.clientH + 50);
      check('…the header (close, question) and the actions are on screen', onScreen(l, 'close') && onScreen(l, 'actions') && l.scroll && l.actions && l.actions.top >= l.scroll.bottom);
      check('…with Make an idea, Archive and Dismiss', await dialog.getByRole('button', { name: 'Make an idea' }).isVisible() && await dialog.getByRole('button', { name: 'Archive' }).isVisible() && await dialog.getByRole('button', { name: 'Dismiss' }).isVisible());
      const table = dialog.locator('.md table');
      check(`…its table is a table: 3 heads, 6 rows, no raw pipes (${await table.locator('th').count()} heads, ${await table.locator('tbody tr').count()} rows)`,
        (await table.count()) === 1 && (await table.locator('th').count()) === 3 && (await table.locator('tbody tr').count()) === 6 && !(await dialog.locator('[data-answer-scroll]').innerText()).includes('|---'));
      const wide = await dialog.locator('.md-table').evaluate(e => ({ sw: e.scrollWidth, cw: e.clientWidth }));
      results.push(`INFO ${tag}: the table's box ${wide.cw} px, its table ${wide.sw} px`);
      check(`…the page itself doesn't scroll sideways (${l.pageX} px over)`, l.pageX <= 0);
      await p.screenshot({ path: `${out}/${tag}-long-top.png` });
      await dialog.locator('[data-answer-scroll]').evaluate(e => { e.scrollTop = e.scrollHeight; }); await pause(300);
      l = await layout();
      check('scrolled to its end, the header and actions stay put', onScreen(l, 'close') && onScreen(l, 'actions'));
      await p.screenshot({ path: `${out}/${tag}-long-end.png` });
      // Respond's box (T105; Make an idea's box was D356's), opened in the long dialog: still on screen
      await tap(dialog.getByRole('button', { name: 'Respond' })); await pause(400);
      l = await layout();
      check(`Respond opens an empty box, focused, under the answer; box and buttons on screen (${l.dialog?.top}–${l.dialog?.bottom})`,
        (await dialog.locator('textarea').inputValue()) === '' && await p.evaluate(() => document.activeElement?.tagName === 'TEXTAREA') && onScreen(l, 'box') && onScreen(l, 'actions') && onScreen(l, 'dialog'));
      check('…Send waits for text', await dialog.getByRole('button', { name: 'Send' }).isDisabled());
      await p.screenshot({ path: `${out}/${tag}-long-respond-box.png` });
      await tap(dialog.getByRole('button', { name: 'Cancel' })); await pause(300);
      check('Cancel puts the four buttons back', await dialog.getByRole('button', { name: 'Archive' }).isVisible());
      await p.keyboard.press('Escape'); await pause(900);

      // 2. Q3's short answer: no scroll, the actions right under it
      await qs.scrollIntoViewIfNeeded(); await tap(card('Q3')); await pause(1300);
      l = await layout();
      check(`Q3's short answer doesn't scroll (${l.scrollH} in ${l.clientH} px); the dialog fits`, l.scrollH <= l.clientH + 1 && onScreen(l, 'dialog') && onScreen(l, 'actions'));
      await p.screenshot({ path: `${out}/${tag}-short.png` });
      await p.keyboard.press('Escape'); await pause(900);

      // 3. Q68, waiting: it opens read only (T80): the question, "Waiting for the PM", no actions
      await tap(card('Q68')); await pause(1300);
      check('a waiting question (Q68) opens read only: "Waiting for the PM", no actions', (await dialog.count()) === 1 && (await dialog.innerText()).includes('Waiting for the PM')
        && (await dialog.getByRole('button', { name: /^(Archive|Dismiss|Make an idea|Unarchive)$/ }).count()) === 0);
      await p.keyboard.press('Escape'); await pause(900);

      // 4. the archive: Archived · 2 at the foot; it opens Q2 and Q1, each opening its read-only dialog
      const link = qs.locator('[data-archive] > button');
      // T67: one left edge per column; the link's words start where the Questions heading does (its glyph)
      const edge = await qs.evaluate(s => { const hd = s.querySelector('[data-questions-head]'), h = hd.getBoundingClientRect().left + parseFloat(getComputedStyle(hd).paddingLeft), l = s.querySelector('[data-archive] > button'), pad = parseFloat(getComputedStyle(l).paddingLeft); return [Math.round(h), Math.round(l.getBoundingClientRect().left + pad)]; });
      check(`the link's words sit on the heading's left edge (${edge[0]} and ${edge[1]} px)`, Math.abs(edge[0] - edge[1]) <= 1);
      check(`a quiet "Archived · 2" link at the foot (${await link.innerText()})`, /^Archived · 2$/.test((await link.innerText()).trim()));
      await link.scrollIntoViewIfNeeded(); await tap(link); await pause(500);
      const arch = qs.locator('[aria-label="Archived questions"] > [role="listitem"]'), at = await arch.allInnerTexts();
      check(`it opens the archive: newest put away first, Q2 Archived, Q1 Made into idea T90 (${JSON.stringify(at.map(t => t.split('\n').pop()))})`,
        at.length === 2 && at[0].includes('Q2') && /Archived$/.test(at[0].trim()) && at[1].includes('Q1') && /Made into idea T90$/.test(at[1].trim()));
      await qs.screenshot({ path: `${out}/${tag}-archive.png` });
      await tap(arch.nth(1)); await pause(1300);
      const dt = (await dialog.count()) ? await dialog.innerText() : '';
      check('an archived one opens read only: Archived, Unarchive, its idea; no Archive, Dismiss or Make an idea',
        dt.includes('Archived') && dt.includes('Made into idea T90') && await dialog.getByRole('button', { name: 'Unarchive' }).isVisible()
        && (await dialog.getByRole('button', { name: /^(Archive|Dismiss|Make an idea)$/ }).count()) === 0);
      await p.screenshot({ path: `${out}/${tag}-archived-dialog.png` });
      await p.keyboard.press('Escape'); await pause(900);

      // 5. each action from the dialog (dark only: the same code in light)
      if (mode === 'dark') {
        await qs.scrollIntoViewIfNeeded(); await tap(card('Q3')); await pause(1200);
        await tap(dialog.getByRole('button', { name: 'Archive' })); await pause(1200);
        check('Archive: Q3 leaves the list, its answer leaves Your work, the archive counts 3', (await card('Q3').count()) === 0 && (await p.locator('[data-stack-card="answer-Q3"]').count()) === 0
          && /archived · 3/i.test(await link.innerText()) && (await arch.allInnerTexts())[0]?.includes('Q3'));
        await tap(card('Q67')); await pause(1200);
        await tap(dialog.getByRole('button', { name: 'Dismiss' })); await pause(1200);
        check('Dismiss: Q67 leaves the list, and the archive doesn\'t have it', (await card('Q67').count()) === 0 && !(await arch.allInnerTexts()).some(t => t.includes('Q67')) && /archived · 3/i.test(await link.innerText()));
        // Unarchive Q2, then make it an idea
        await tap(arch.filter({ hasText: 'Q2' }).first()); await pause(1200);
        await tap(dialog.getByRole('button', { name: 'Unarchive' })); await pause(1200);
        check('Unarchive: Q2 is back in the list, and not in Your work', (await card('Q2').count()) === 1 && /archived · 2/i.test(await link.innerText()) && (await p.locator('[data-stack-card="answer-Q2"]').count()) === 0);
        await tap(card('Q2')); await pause(1200);
        // Make an idea (T105): the PM writes it; the preview's stand-in replies
        await tap(dialog.getByRole('button', { name: 'Make an idea' })); await pause(400);
        await p.screenshot({ path: `${out}/${tag}-make-idea.png` });
        await p.evaluate(() => window.dispatchEvent(new CustomEvent('rm-sample-answer', { detail: { id: 'Q2', text: 'Link the release notes from the board' } }))); await pause(600);
        await p.keyboard.press('Escape'); await pause(900);
        const ideas = p.locator('[role="list"][aria-label="Ideas"]').first();
        const idea = ideas.locator('[role="button"]').filter({ hasText: 'Link the release notes from the board' }).first();
        const made = await arch.filter({ hasText: 'Q2' }).first().innerText().catch(() => '');
        const id = /Made into idea (T\d+)/.exec(made)?.[1];
        check(`Make an idea: the idea is in Ideas with the typed text; Q2 is archived, Made into idea ${id}`, (await idea.count()) === 1 && (await card('Q2').count()) === 0 && !!id
          && (await idea.getAttribute('aria-label'))?.startsWith(id + ':'));
        // Q1, made into idea T90, back from the archive: its link, never Make an idea again
        await tap(arch.filter({ hasText: 'Q1' }).first()); await pause(1200);
        await tap(dialog.getByRole('button', { name: 'Unarchive' })); await pause(1200);
        await tap(card('Q1')); await pause(1200);
        check('Unarchive after Make an idea: no Make an idea, "Made into idea T90" with Archive and Dismiss', (await dialog.getByRole('button', { name: 'Make an idea' }).count()) === 0
          && (await dialog.innerText()).includes('Made into idea T90') && await dialog.getByRole('button', { name: 'Archive' }).isVisible() && (await p.locator('[data-stack-card="answer-Q1"]').count()) === 0);
        await p.screenshot({ path: `${out}/${tag}-unarchived-idea.png` });
        await p.keyboard.press('Escape'); await pause(900);
        await idea.scrollIntoViewIfNeeded(); await tap(idea); await pause(1300);
        const back = dialog.getByRole('button', { name: 'Q2 and its answer' });
        check('…the idea\'s dialog links back: "Made from Q2 and its answer"', await back.isVisible());
        await p.screenshot({ path: `${out}/${tag}-idea-link.png` });
        await tap(back); await pause(1500);
        check('…which opens Q2\'s dialog, its answer and "Made into idea"', (await dialog.count()) === 1 && (await dialog.innerText()).includes('Yes, with 0.4.2') && (await dialog.innerText()).includes(`Made into idea ${id}`));
        await p.screenshot({ path: `${out}/${tag}-question-from-idea.png` });
      }
      await ctx.close();
    }
  }
} finally { await b.close(); server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`t69-check: ${results.filter(r => r.startsWith('PASS')).length} PASS, ${failed} FAIL`);
process.exit(failed ? 1 : 0);
