#!/usr/bin/env node
// T105's checks: Respond on an answer and Make an idea written by the PM. On the sample preview with ?questions
// (e2e/fixture/questions.json: Q3 answered, Q4 waiting), at 1440×900 (mouse) and 402×874 (touch), dark and light. The
// preview stands in for the PM: a `rm-sample-answer` event {id, text} answers the thread's open turn (api.ts).
// 1. Q3's actions read Make an idea, Respond, Archive, Dismiss; Respond opens a box; Send puts the response under the
//    answer, "Waiting for the PM", and only Archive and Dismiss stay; the card reads "Waiting · 1 response";
// 2. the PM's reply: the dialog shows the answer, the response and its answer; the actions are back;
// 3. Make an idea: "Writing…" (off); the PM's reply: the idea in Ideas, Q3 archived "Made into idea T…", its link opens
//    the idea, which links back to Q3.
// Shots into <out>/<width>-<mode>-*.png; PASS/FAIL per check into <out>/results.txt; exits non-zero on a FAIL or a page
// error. Run by t105-pc.sh on the PC (browsers never run on the laptop).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't105-out');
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
const RESPONSE = 'Can you split the fixture now, before the next run?';
const REPLY = 'Yes: split into four parts on `perf/search`; each indexes in under a minute.';
const IDEA = 'Split the search fixture into four parts so a run never waits an hour on the index.';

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
      const pm = (id, text) => p.evaluate(([id, text]) => window.dispatchEvent(new CustomEvent('rm-sample-answer', { detail: { id, text } })), [id, text]);
      await p.goto(base + `?questions&mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1400);
      const qs = p.locator('section[aria-label="Questions"]').first();
      const card = id => qs.locator('[role="list"][aria-label="Questions"] > [role="listitem"]').filter({ hasText: id }).first();
      const actions = () => dialog.locator('[data-question-actions] button').allInnerTexts();

      // 1. Respond
      await qs.scrollIntoViewIfNeeded(); await tap(card('Q3')); await pause(1300);
      const order = await actions();
      check(`Q3's actions: Make an idea, Respond, Archive, Dismiss (${order.join(', ')})`, order.join('|') === 'Make an idea|Respond|Archive|Dismiss');
      const respond = dialog.getByRole('button', { name: 'Respond' });
      const look = await respond.evaluate(e => ({ cls: e.className }));
      const start = await dialog.getByRole('button', { name: 'Archive' }).evaluate(e => e.className);
      check('…Respond is an outline button, the same as Archive', look.cls === start);
      await p.screenshot({ path: `${out}/${tag}-1-answered.png` });
      await tap(respond); await pause(400);
      const box = dialog.getByRole('textbox', { name: 'Response' });
      check('Respond opens an empty "Response" box, focused; Send waits for text', (await box.inputValue()) === '' && await box.evaluate(e => e === document.activeElement)
        && await dialog.getByRole('button', { name: 'Send' }).isDisabled());
      await box.fill(RESPONSE); await pause(200);
      await p.screenshot({ path: `${out}/${tag}-2-respond-box.png` });
      await tap(dialog.getByRole('button', { name: 'Send' })); await pause(900);
      const sent = dialog.locator('[data-thread-response]');
      check('Send: the response sits under the answer, "You responded", "Waiting for the PM"', (await sent.count()) === 1 && (await sent.innerText()).includes('You responded')
        && (await sent.innerText()).includes(RESPONSE) && (await sent.locator('[data-thread-waiting]').count()) === 1);
      check(`…only Archive and Dismiss while it waits (${(await actions()).join(', ')})`, (await actions()).join('|') === 'Archive|Dismiss');
      await p.screenshot({ path: `${out}/${tag}-3-response-waiting.png` });
      await p.keyboard.press('Escape'); await pause(900);
      const line = await card('Q3').innerText();
      check(`Q3's card: waiting, 1 response (${line.split('\n').pop()})`, /Waiting.*· 1 response$/.test(line.split('\n').pop().trim()));
      await qs.screenshot({ path: `${out}/${tag}-4-card-waiting.png` });

      // 2. the PM's reply
      await pm('Q3', REPLY); await pause(800);
      const after = await card('Q3').innerText();
      check(`the PM answers: Q3's card reads Answered · 1 response (${after.split('\n').pop()})`, /^Answered · 1 response$/.test(after.split('\n').pop().trim()));
      await tap(card('Q3')); await pause(1300);
      const all = await dialog.innerText();
      check('the dialog shows the thread: the answer, the response, its answer; nothing waiting', all.includes('52 minutes') && all.includes(RESPONSE) && all.includes('each indexes in under a minute')
        && (await dialog.locator('[data-thread-waiting]').count()) === 0
        && all.indexOf('52 minutes') < all.indexOf(RESPONSE) && all.indexOf(RESPONSE) < all.indexOf('each indexes in under a minute'));
      check('…and the four actions are back', (await actions()).join('|') === 'Make an idea|Respond|Archive|Dismiss');
      await dialog.locator('[data-answer-scroll]').evaluate(e => { e.scrollTop = e.scrollHeight; }); await pause(300);
      await p.screenshot({ path: `${out}/${tag}-5-thread.png` });

      // 3. Make an idea
      await tap(dialog.getByRole('button', { name: 'Make an idea' })); await pause(600);
      const writing = dialog.locator('[data-make-idea="writing"]');
      check('Make an idea: the button reads "Writing…", off; Respond is off too', (await writing.count()) === 1 && (await writing.innerText()).trim() === 'Writing…' && await writing.isDisabled()
        && await dialog.getByRole('button', { name: 'Respond' }).isDisabled());
      await p.screenshot({ path: `${out}/${tag}-6-writing.png` });
      await p.keyboard.press('Escape'); await pause(900);
      check('…Q3\'s card reads "Writing an idea…"', (await card('Q3').innerText()).includes('Writing an idea…'));
      await qs.screenshot({ path: `${out}/${tag}-7-card-writing.png` });
      await pm('Q3', IDEA); await pause(900);
      const ideas = p.locator('[role="list"][aria-label="Ideas"]').first();
      const idea = ideas.locator('[role="button"]').filter({ hasText: IDEA }).first();
      const named = (await idea.count()) ? await idea.getAttribute('aria-label') : '';
      const id = /^(T\d+):/.exec(named ?? '')?.[1];
      check(`the PM's idea is in Ideas (${id}); Q3 leaves the list`, !!id && (await card('Q3').count()) === 0);
      await idea.scrollIntoViewIfNeeded(); await pause(300);
      await p.screenshot({ path: `${out}/${tag}-8-idea.png` });
      await tap(idea); await pause(1300);
      const back = dialog.getByRole('button', { name: 'Q3 and its answer' });
      check('the idea\'s dialog links back: "Made from Q3 and its answer"', await back.isVisible());
      await p.screenshot({ path: `${out}/${tag}-9-idea-dialog.png` });
      await tap(back); await pause(1300);
      const q3 = (await dialog.count()) ? await dialog.innerText() : '';
      check(`…which opens Q3: Archived, the thread, "Made into idea ${id}"`, q3.includes('Archived') && q3.includes(RESPONSE) && q3.includes(`Made into idea ${id}`)
        && await dialog.getByRole('button', { name: `idea ${id}` }).isVisible());
      await p.screenshot({ path: `${out}/${tag}-10-question-made.png` });
      await ctx.close();
    }
  }
} finally { await b.close(); server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`t105-check: ${results.filter(r => r.startsWith('PASS')).length} PASS, ${failed} FAIL`);
process.exit(failed ? 1 : 0);
