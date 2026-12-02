#!/usr/bin/env node
// T396: every answer in Your work takes images under its notes (To do's ImageField: Add image, a paste or a drop). On
// the fixture server (fixture-server.mjs, FIXTURE_DIST: the build to show; its sample state), the same frames before
// (main's build) and after (this branch's):
//   node e2e/t396-capture.mjs <out> <dist> [before|after]
//   decide-<w>-<theme>-<phase>.png   D12 (a decide with options): its words typed and (after) two images, picked + dropped
//   look-<w>-<theme>-<phase>.png     L7 (a look alone): its words typed and (after) two images, picked + pasted
//   run-<w>-<theme>-<phase>.png      R4 (a run): its words typed and (after) two images, picked + dropped
// 1440 x 900 (2x) and 390 x 844 (3x, a phone), dark and light, reduced motion, settled, the notes' field scrolled into
// view. After only, PASS/FAIL checks: Add image shows under the notes; a picked, a pasted and a dropped image each show
// as a thumbnail; the answer waits while one uploads; the answer (the decide's box Send, the look's Good, the run's
// Done) posts with both images' paths. `before` logs NOTE lines. Exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t396-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (ok || extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't396-'));
const s = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
s.watch = { ...s.watch, runs: [] };
fs.writeFileSync(path.join(tmp, 'state.json'), JSON.stringify(s));
const PICKED = path.join(here, 'fixture', 'screenshot.jpg');
const SECOND = fs.readFileSync(path.join(here, 'fixture', 'target.jpg')).toString('base64');

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: path.join(tmp, 'state.json'), FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 390: { w: 390, h: 844, scale: 3, phone: true } };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const errors = [];
const CARDS = [
  { which: 'decide', id: 'D12', words: 'Blue, but like this mock', second: 'drop' },
  { which: 'look', id: 'L7', words: 'the gap under the header is off', second: 'paste' },
  { which: 'run', id: 'R4', words: 'it printed this instead', second: 'drop' },
];

/** The second image: a paste (Cmd+V of a screenshot) or a drop of a file on the images field (Playwright's drop: a
 * DataTransfer made in the page, dispatched on the field). */
const second = async (p, how) => {
  const dt = await p.evaluateHandle(([b64, how]) => {
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([bin], how + '.jpg', { type: 'image/jpeg' }));
    return dt;
  }, [SECOND, how]);
  if (how === 'paste') { await p.evaluate(dt => window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })), dt); return; }
  const field = p.getByRole('dialog').locator('[data-image-field]');
  for (const type of ['dragenter', 'dragover', 'drop']) await field.dispatchEvent(type, { dataTransfer: dt });
};
/** Holds the next upload until `release()`, so "the answer waits while one uploads" can be seen. */
async function holdUpload(p) {
  let release; const gate = new Promise(r => (release = r));
  await p.route('**/api/upload**', async route => { await gate; await route.continue(); }, { times: 1 });
  return () => release();
}
const settle = async p => {
  await p.evaluate(() => document.activeElement?.blur?.()); await pause(200);
  await p.evaluate(() => Promise.all([...document.querySelectorAll('[role="dialog"] img')].map(i => i.decode().catch(() => {}))));
  await pause(400);
};

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const theme of ['dark', 'light']) for (const size of [1440, 390]) {
    const { w, h, scale, phone } = SIZES[size], name = `${size}-${theme}`;
    for (const card of CARDS) {
      const { srv, base } = await serve();
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
      const actions = []; p.on('request', r => { if (r.url().endsWith('/api/action') && r.method() === 'POST') { const a = JSON.parse(r.postData() ?? '{}'); if (a.kind !== 'viewed') actions.push(a); } });
      const press = l => (phone ? l.tap() : l.click());
      const tag = `${name} ${card.which}`;
      try {
        await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
        await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
        await p.evaluate(() => document.fonts.ready); await pause(800);
        if (!phone) await p.mouse.move(w - 4, h - 4);
        await p.evaluate(x => dispatchEvent(new CustomEvent('rm-open', { detail: x })), card.id); await pause(1200);
        const dialog = p.getByRole('dialog');
        const notes = dialog.locator('#comment');
        await press(notes); await notes.fill(card.words);
        const add = dialog.getByRole('button', { name: 'Add image', exact: true });
        must((await add.count()) === 1, `${tag}: Add image shows under the notes`);
        const answerButton = card.which === 'decide' ? dialog.getByRole('button', { name: 'Send', exact: true })
          : dialog.getByRole('button', { name: card.which === 'look' ? 'Good' : 'Done', exact: true });
        if (after) {
          await dialog.locator('input[type="file"]').setInputFiles(PICKED); await pause(800);
          const thumbs = dialog.getByRole('list', { name: 'Images' }).locator('img');
          must((await thumbs.count()) === 1, `${tag}: a picked image shows as a thumbnail`);
          const release = await holdUpload(p);
          await second(p, card.second); await pause(400);
          must(await answerButton.isDisabled() && (await dialog.innerText()).includes('Waiting for the images'), `${tag}: the answer waits while an image uploads`);
          release(); await pause(1000);
          must((await thumbs.count()) === 2 && await answerButton.isEnabled(), `${tag}: a ${card.second === 'paste' ? 'pasted' : 'dropped'} image shows too, and the answer is back`);
          await dialog.locator('[data-image-field]').scrollIntoViewIfNeeded();
        } else {
          await notes.scrollIntoViewIfNeeded();
        }
        await settle(p);
        await p.screenshot({ path: `${out}/${card.which}-${name}-${phaseArg}.png` });
        if (after) {
          await press(answerButton); await pause(1200);
          const sent = actions.filter(a => a.kind === 'answer');
          const want = card.which === 'decide' ? card.words : `${card.which === 'look' ? 'Good' : 'Done'}: ${card.words}`;
          must(sent.length === 1 && sent[0].id === card.id && sent[0].text === want && sent[0].images?.length === 2 && sent[0].images.every(i => /^attachments\/[a-z0-9-]+\.jpg$/.test(i)),
            `${tag}: ${card.which === 'decide' ? 'Send' : card.which === 'look' ? 'Good' : 'Done'} posts the answer with both images' paths`, sent);
          must((await dialog.count()) === 0, `${tag}: the dialog closes`);
        }
      } finally { await ctx.close(); srv.kill(); }
    }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t396-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
