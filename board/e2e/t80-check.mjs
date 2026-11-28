#!/usr/bin/env node
// T80's checks: New question (the add menu, T259) takes images as New idea does (a paste anywhere in the form, Add image's picker,
// thumbnails with an ×); the question's card says "2 images"; its dialog shows the thumbnails, each opening full size
// in a new tab; a waiting one opens read only (the question, its images, "Waiting for the PM"); Make an idea carries them to the idea. On the sample preview with ?questions=t80 (T49's Q3 answered with
// two images, Q4 waiting with one), at 1440×900 (mouse) and 402×874 (touch), dark and light. Shots into
// <out>/<width>-<mode>-*.png; PASS/FAIL per check into <out>/results.txt; exits non-zero on a FAIL or a page error.
// Run by t80-pc.sh on the PC (browsers never run on the laptop).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { openAdd, closeAdd, sendOf, isOpen, FIELD } from './add-menu.mjs';
import { openRail } from './rail.mjs';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't80-out');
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
const shotFile = path.join(here, 'fixture', 'screenshot.jpg'), targetB64 = fs.readFileSync(path.join(here, 'fixture', 'target.jpg')).toString('base64');

const b = await chromium.launch({ executablePath: exe, headless: true });
openRail(b); // T268: Ideas' column open on desktop, as these checks read it
try {
  for (const [label, w, h, phone] of [['1440', 1440, 900, false], ['402', 402, 874, true]]) {
    for (const mode of ['dark', 'light']) {
      const tag = `${label}-${mode}`;
      const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}`);
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      const tap = l => (phone ? l.tap() : l.click());
      const dialog = p.getByRole('dialog');
      await p.goto(base + `?questions=t80&mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1400);
      const qs = p.locator('section[aria-label="Questions"]').first();
      const list = qs.locator('[role="list"][aria-label="Questions"] > [role="listitem"]');
      const card = id => list.filter({ hasText: id }).first();

      // 1. the cards: "2 images" under Answered, "1 image" under Waiting
      await qs.scrollIntoViewIfNeeded();
      const line = async id => (await card(id).locator('[data-question-images]').innerText().catch(() => '')).trim();
      check(`Q3's card says "2 images", Q4's "1 image" (${await line('Q3')} / ${await line('Q4')})`, (await line('Q3')) === '2 images' && (await line('Q4')) === '1 image');
      await qs.screenshot({ path: `${out}/${tag}-cards.png` });

      // 2. Q3's dialog: its two thumbnails, the first opening the full image in a new tab
      await tap(card('Q3')); await pause(1300);
      const thumbs = dialog.locator('[data-answer] [data-thumb]');
      check(`Q3's dialog shows its 2 thumbnails above the answer (${await thumbs.count()})`, (await thumbs.count()) === 2
        && await dialog.evaluate(d => { const t = d.querySelector('[data-answer] [data-thumb]'), md = d.querySelector('[data-answer] .md'); return !!t && !!md && t.getBoundingClientRect().bottom <= md.getBoundingClientRect().top; }));
      check('…none can be removed there', (await dialog.getByRole('button', { name: /^Remove image/ }).count()) === 0);
      await p.screenshot({ path: `${out}/${tag}-dialog.png` });
      const thumbW = await thumbs.first().locator('img').evaluate(i => i.getBoundingClientRect().width);
      if (phone) {
        // T111: on the phone a thumbnail is a button that opens the image in the viewer over the dialog
        await tap(thumbs.first()); await pause(900);
        const viewer = p.locator('[data-image-viewer]');
        const full = (await viewer.count()) ? await viewer.locator('img').first().evaluate(i => i.naturalWidth) : 0;
        check(`…a thumbnail opens the full image in the viewer (${full} px wide, the thumbnail ${Math.round(thumbW)})`, full > thumbW * 2);
        await p.keyboard.press('Escape'); await pause(700);
      } else {
        const [tab] = await Promise.all([ctx.waitForEvent('page'), tap(thumbs.first())]);
        await tab.waitForLoadState(); await pause(300);
        const full = await tab.evaluate(() => { const i = document.querySelector('img'); return i ? i.naturalWidth : 0; });
        check(`…a thumbnail opens the full image in a new tab (${full} px wide, the thumbnail ${Math.round(thumbW)})`, full > thumbW * 2);
        await tab.close();
        await p.bringToFront();
      }
      await p.keyboard.press('Escape'); await pause(900);

      // 2b. Q4, waiting: it opens read only, the question, its image and "Waiting for the PM", no actions
      await qs.scrollIntoViewIfNeeded(); await tap(card('Q4')); await pause(1300);
      const wt = (await dialog.count()) ? await dialog.innerText() : '';
      check(`Q4 (waiting) opens read only: its question, 1 thumbnail, "Waiting for the PM" (${await dialog.locator('[data-thumb]').count()} thumbnails)`,
        wt.includes('Is the billing empty state') && wt.includes('Waiting for the PM') && (await dialog.locator('[data-question-waiting] [data-thumb]').count()) === 1);
      check('…no actions, and the image can\'t be removed', (await dialog.getByRole('button', { name: /^(Archive|Dismiss|Make an idea|Unarchive)$/ }).count()) === 0
        && (await dialog.getByRole('button', { name: /^Remove image/ }).count()) === 0);
      await p.screenshot({ path: `${out}/${tag}-waiting.png` });
      await p.keyboard.press('Escape'); await pause(900);

      // 3. New question, in the add menu (T259; was Ask a question on the Questions head): New idea's fields as a question
      const form = await openAdd(p, 'question', tap);
      check('New question opens with the Question field focused, Add image and "or paste one" under it', (await form.innerText()).includes('New question')
        && await p.evaluate(() => document.activeElement?.id === 'add-question-text') && await form.getByRole('button', { name: 'Add image' }).isVisible() && (await form.innerText()).includes('or paste one'));
      // a paste anywhere in the form (here the form's panel, not the field) attaches the image
      await form.evaluate((d, b64) => {
        const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0)), dt = new DataTransfer();
        dt.items.add(new File([bytes], 'pasted.jpg', { type: 'image/jpeg' }));
        d.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      }, targetB64);
      await pause(600);
      const ask = form.locator('ul[aria-label="Images"] > li');
      check(`a pasted image shows as a thumbnail with an × (${await ask.count()})`, (await ask.count()) === 1 && await form.getByRole('button', { name: 'Remove image 1' }).isVisible());
      check('…in New question only, not the other forms (they stay mounted, inert)', (await p.locator('[data-fab-level="task"] ul[aria-label="Images"] > li, [data-fab-level="idea"] ul[aria-label="Images"] > li').count()) === 0);
      await form.locator('input[aria-label="Choose images"]').setInputFiles(shotFile); await pause(600);
      check(`Add image's picker adds a second (${await ask.count()})`, (await ask.count()) === 2 && await form.getByRole('button', { name: 'Remove image 2' }).isVisible());
      await form.locator(FIELD.question).fill('Which of these is the current header?'); await pause(200);
      await p.screenshot({ path: `${out}/${tag}-ask-two.png` });
      await tap(form.getByRole('button', { name: 'Remove image 1' })); await pause(300);
      check(`the × removes one (${await ask.count()} left)`, (await ask.count()) === 1);
      await tap(sendOf(p, 'question')); await pause(1300);
      const asked = list.filter({ hasText: 'Which of these is the current header?' }).first();
      check(`Ask adds the question, Waiting, its card saying "1 image" (${(await asked.innerText().catch(() => '')).replace(/\n/g, ' | ')})`,
        !(await isOpen(p)) && (await asked.locator('[data-question-images]').innerText().catch(() => '')).trim() === '1 image' && (await asked.innerText()).includes('Waiting'));
      await qs.screenshot({ path: `${out}/${tag}-asked.png` });
      // the next New question starts empty: the draft's images went with the question
      await openAdd(p, 'question', tap);
      check('the next New question starts with no images', (await ask.count()) === 0 && (await form.locator(FIELD.question).inputValue()) === '');
      await closeAdd(p);

      // 4. Make an idea from Q3 (dark only: the same code in light): the idea carries both images
      if (mode === 'dark') {
        await qs.scrollIntoViewIfNeeded(); await tap(card('Q3')); await pause(1200);
        await tap(dialog.getByRole('button', { name: 'Make an idea' })); await pause(400);
        // the PM writes the idea (T105); the preview's stand-in replies
        await p.evaluate(() => window.dispatchEvent(new CustomEvent('rm-sample-answer', { detail: { id: 'Q3', text: 'Split the search fixture' } }))); await pause(800);
        await p.keyboard.press('Escape'); await pause(900);
        const ideas = p.locator('[role="list"][aria-label="Ideas"]').first();
        const idea = ideas.locator('[role="button"]').filter({ hasText: 'Split the search fixture' }).first();
        check(`Make an idea: the idea's card says "2 images" (${(await idea.innerText().catch(() => '')).replace(/\n/g, ' | ')})`, (await idea.innerText().catch(() => '')).includes('2 images'));
        await idea.scrollIntoViewIfNeeded(); await tap(idea); await pause(1300);
        check(`…and its dialog has the two thumbnails (${await dialog.locator('[data-thumb]').count()})`, (await dialog.locator('[data-thumb]').count()) === 2);
        await p.screenshot({ path: `${out}/${tag}-idea.png` });
      }
      await ctx.close();
    }
  }
} finally { await b.close(); server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`t80-check: ${results.filter(r => r.startsWith('PASS')).length} PASS, ${failed} FAIL`);
process.exit(failed ? 1 : 0);
