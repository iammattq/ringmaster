#!/usr/bin/env node
// T99's checks: Assess on an idea. On the sample preview with ?assess (e2e/fixture/assess.json: T4 assessed, Q5's answer;
// T10 mid-assessment, Q6; T5 not yet), at 1440×900 (mouse) and 402×874 (touch), dark and light:
//   the cards: T4 "Assessed", T10 "Assessing…", T5 neither;
//   T10's dialog: Assess off (its assessment waits);
//   T5's dialog: Queue, Assess, Start, Drop; Assess in levain's info tone (--color-info-fg), outlined as Start is;
//   Assess on T5: the dialog closes, T5's card says "Assessing…", and Questions has a waiting card "Assess T5: …";
//   T4's Assessed opens its answer.
// Shots into <out>/<width>-<mode>-*.png; PASS/FAIL per check into <out>/results.txt; exits non-zero on a FAIL or a page
// error. Run by t99-pc.sh on the PC (browsers never run on the laptop).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't99-out');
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
      await p.goto(base + `?assess&mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1400);
      const ideas = p.locator('[role="list"][aria-label="Ideas"]').first();
      const idea = id => ideas.locator(`[data-open-on-tap][data-id="${id}"]`).first();
      const state = async id => (await idea(id).locator('[data-assess]').getAttribute('data-assess', { timeout: 500 }).catch(() => null)) ?? 'none';

      // 1. the cards
      await ideas.scrollIntoViewIfNeeded();
      const [s4, s10, s5] = [await state('T4'), await state('T10'), await state('T5')];
      check(`the cards: T4 Assessed, T10 Assessing…, T5 neither (${s4}, ${s10}, ${s5})`, s4 === 'assessed' && s10 === 'assessing' && s5 === 'none'
        && (await idea('T4').locator('[data-assess] button').innerText()) === 'Assessed' && (await idea('T10').locator('[data-assess]').innerText()).trim() === 'Assessing…');
      await ideas.screenshot({ path: `${out}/${tag}-cards.png` });

      // 2. T10's dialog: Assess is off while its assessment waits
      await tap(idea('T10')); await pause(1300);
      const assessBtn = dialog.getByRole('button', { name: 'Assess', exact: true });
      check('T10 (being assessed): Assess is off, Queue and Start on', await assessBtn.isDisabled()
        && await dialog.getByRole('button', { name: 'Queue', exact: true }).isEnabled() && await dialog.getByRole('button', { name: 'Start', exact: true }).isEnabled());
      await p.screenshot({ path: `${out}/${tag}-assessing-dialog.png` });
      await p.keyboard.press('Escape'); await pause(900);

      // 3. T5's dialog: the order and the tone
      await ideas.scrollIntoViewIfNeeded(); await tap(idea('T5')); await pause(1300);
      const order = await dialog.locator('[data-dialog-actions] button').allInnerTexts();
      check(`T5's actions: Queue, Assess, Start, Drop (${order.join(', ')})`, order.join(',') === 'Queue,Assess,Start,Drop');
      const tone = await dialog.evaluate(d => {
        const btns = [...d.querySelectorAll('[data-dialog-actions] button')];
        const btn = btns.find(x => x.textContent === 'Assess'), start = btns.find(x => x.textContent === 'Start');
        const probe = document.createElement('span'); probe.style.color = 'var(--color-info-fg)'; document.body.appendChild(probe);
        const info = getComputedStyle(probe).color; probe.remove();
        return { color: getComputedStyle(btn).color, info, start: getComputedStyle(start).color, sameShape: btn.className.includes('pill-gradient-border') && start.className.includes('pill-gradient-border'), on: !btn.disabled };
      });
      check(`Assess is in the info tone (${tone.color}, info ${tone.info}, Start ${tone.start}), outlined as Start, and on`, tone.color === tone.info && tone.color !== tone.start && tone.sameShape && tone.on);
      await p.screenshot({ path: `${out}/${tag}-dialog.png` });
      await dialog.locator('[data-dialog-actions]').screenshot({ path: `${out}/${tag}-actions.png` });

      // 4. Assess on T5: a waiting question "Assess T5: …", and the card says Assessing…
      await tap(assessBtn); await pause(1300);
      const qs = p.locator('section[aria-label="Questions"]').first();
      const asked = qs.locator('[role="list"][aria-label="Questions"] > [role="listitem"]').filter({ hasText: 'Assess T5:' }).first();
      const askedText = (await asked.innerText({ timeout: 1000 }).catch(() => '')).replace(/\n/g, ' | ');
      check(`Assess closes the dialog; T5's card says Assessing… (${await state('T5')})`, (await dialog.count()) === 0 && (await state('T5')) === 'assessing');
      check(`…and Questions has it, Waiting (${askedText.slice(0, 90)})`, askedText.includes('Assess T5: The comment box cuts off long text.') && askedText.includes('Waiting'));
      await ideas.scrollIntoViewIfNeeded(); await ideas.screenshot({ path: `${out}/${tag}-after-assess.png` });
      await qs.scrollIntoViewIfNeeded(); await qs.screenshot({ path: `${out}/${tag}-questions.png` });

      // 5. T4's Assessed opens the answer
      await ideas.scrollIntoViewIfNeeded(); await tap(idea('T4').locator('[data-assess] button')); await pause(1300);
      const at = (await dialog.count()) ? await dialog.innerText() : '';
      check('T4\'s Assessed opens its answer (Q5)', at.includes('Q5') && at.includes('Small to medium') && at.includes('Open forks'));
      await p.screenshot({ path: `${out}/${tag}-answer.png` });
      await ctx.close();
    }
  }
} finally { await b.close(); server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`t99-check: ${results.filter(r => r.startsWith('PASS')).length} PASS, ${failed} FAIL`);
process.exit(failed ? 1 : 0);
