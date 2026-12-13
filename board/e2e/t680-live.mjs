#!/usr/bin/env node
// T680's captures and live round trip: an image pasted into an idea chat's Respond box, on the real board server
// (core/board/server.mjs) over a scratch project holding one answered Brainstorm (Q1). The paste is a real one where the
// browser allows it (a PNG drawn in the page, put on the clipboard, then Ctrl+V in the box); the script says which it
// used. The same script runs on the base's page and server (before: T669's head, where the box takes no image) and this
// branch's (after), in the same order (the phone's box first, then the desktop's), dark:
//   box-402-dark-<side>.png     the phone: the Respond box right after the paste (before: nothing; after: the image chip)
//   box-1440-dark-<side>.png    the desktop: the same
//   sent-1440-dark-after.png    the response sent: the typed words and the image in the thread, waiting on the answer
//   answered-1440-dark-after.png  the asker's real answer under it (the round trip)
// After only, the asker is on (a real claude call, as the board makes one): the response asks for the word drawn in the
// image, which is only in the image; PASS when the answer names it.
//   node e2e/t680-live.mjs <out> <before|after> <dist> <server root: the tree whose core/board/server.mjs runs>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, side, distArg, rootArg] = process.argv.slice(2);
if (!outArg || !['before', 'after'].includes(side) || !distArg || !rootArg) { console.error('usage: t680-live.mjs <out> <before|after> <dist> <server root>'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg), serverRoot = path.resolve(rootArg), after = side === 'after';
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const check = (n, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'} ${n}${ok || extra === undefined ? '' : ' ' + JSON.stringify(extra).slice(0, 400)}`);

// the image: a word drawn on a card, only in the picture
const CODE = 'PELICAN';
const SAID = 'What word is written in this screenshot? Answer with the word.';

// the scratch project, as the board's own tests make one, with one Brainstorm answered
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't680-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel);
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
const at = new Date(Date.now() - 10 * 60_000).toISOString(), answeredAt = new Date(Date.now() - 9 * 60_000).toISOString();
put(path.join(repo, '.ringmaster/config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: [], look: [], run: [] });
put(data('team-status.json'), { updated: new Date().toISOString(), people: [], done: [] });
put(data('todo.json'), []);
put(data('next.json'), []);
put(data('ids.json'), { last: { T: 0, Q: 1, F: 0 }, queued: {}, done: {} });
put(data('questions.json'), [{ id: 'Q1', at, text: 'The idea card looks wrong on my phone. Why?', brainstorm: true }]);
put(data('question-answers.json'), { Q1: { at: answeredAt, text: 'Send me a screenshot of what you see.' } });
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo] });
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_')));
const srv = spawn('node', [path.join(serverRoot, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: after ? '' : 'off', RINGMASTER_USAGE_DIR: dir + '/usage' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });

const b = await chromium.launch({ executablePath: exe, headless: true });
const context = async (w, h, phone) => {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: phone ? 3 : 2, colorScheme: 'dark', reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  return ctx;
};
/** The idea view, Q1's chat picked; its Respond box. */
const open = async (p, phone) => {
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(new URL('?mode=dark&tab=idea', base).href, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {});
  await p.waitForSelector('[data-shape]', { timeout: 15_000 });
  await pause(1200);
  const row = p.locator('[data-pane="ideas"] [data-id="Q1"] button').first();
  await (phone ? row.tap() : row.click());
  await p.waitForSelector('[data-pane="chat"][data-idea="Q1"]', { timeout: 10_000 });
  await pause(1200);
  const box = p.locator('[data-chat-composer] textarea').first();
  await box.waitFor({ timeout: 10_000 });
  return box;
};
const shot = async (p, name, s = side) => { await pause(500); await p.screenshot({ path: path.join(out, `${name}-${s}.png`) }); console.log(`saved ${name}-${s}`); };
/** Paste a PNG drawn in the page: through the real clipboard and Ctrl+V when the browser takes it, else a paste event
 *  carrying the same file (what the browser hands the page either way). Returns which. */
const pasteInto = async (p, box) => {
  await box.focus();
  const real = await p.evaluate(async word => {
    const c = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
    const g = c.getContext('2d');
    g.fillStyle = '#f5efe0'; g.fillRect(0, 0, 640, 360);
    g.fillStyle = '#1d3557'; g.font = 'bold 110px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(word, 320, 180);
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    window.__t680png = blob;
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); return true; } catch { return false; }
  }, CODE);
  const before = await images(p);
  if (real) { await p.keyboard.press('Control+V'); await pause(1500); }
  if (real && await images(p) > before) return 'clipboard and Ctrl+V';
  if (!after) return real ? 'clipboard and Ctrl+V (nothing taken)' : 'nothing: the clipboard refused the image';
  console.log(real ? 'the clipboard paste added no chip; sending the paste event' : 'the clipboard refused the image; sending the paste event');
  await p.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([window.__t680png], 'image.png', { type: 'image/png' }));
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await pause(1500);
  return 'a paste event with the file';
};
const images = p => p.locator('[data-chat-composer] [data-image-field] img').count();

try {
  // the phone's box first (no send), then the desktop's, the same on both sides
  {
    const ctx = await context(402, 874, true), p = await ctx.newPage();
    const box = await open(p, true);
    console.log(`phone: pasted by ${await pasteInto(p, box)}`);
    await shot(p, 'box-402-dark');
    if (!after) console.log(`before (phone): image chips ${await images(p)}`);
    else check('phone: the pasted image is a chip under the box', await images(p) === 1);
    await ctx.close();
  }
  {
    const ctx = await context(1440, 900, false), p = await ctx.newPage();
    const box = await open(p, false);
    console.log(`desktop: pasted by ${await pasteInto(p, box)}`);
    await shot(p, 'box-1440-dark');
    if (!after) console.log(`before (desktop): image chips ${await images(p)}`);
    else {
      check('desktop: the pasted image is a chip under the box', await images(p) === 1);
      // the typed words, then Send: the response and its chip in the thread
      await box.fill(SAID);
      await p.locator('[data-chat-composer]').getByRole('button', { name: 'Send', exact: true }).first().click();
      await p.waitForSelector('[data-pane="chat"] [data-message="you"] img', { timeout: 15_000 }).catch(() => {});
      await pause(1500);
      await shot(p, 'sent-1440-dark');
      const q = (readJson(data('questions.json')) ?? []).find(x => x.followUp === 'Q1');
      const png = q?.images?.find(i => /\.png$/.test(i));
      check('the response is kept with its words and the .png', q?.text === SAID && !!png, q);
      check('the image is in the sent bubble', await p.locator('[data-pane="chat"] [data-message="you"] img').count() >= 1);
      check('the box is empty and has no chip after the send', (await box.inputValue()) === '' && await images(p) === 0);
      // the round trip: the asker's real answer (up to 8 minutes)
      let a = null;
      for (let i = 0; i < 160 && !a; i++) { await pause(3000); a = q && readJson(data('question-answers.json'))?.[q.id]; }
      console.log('the asker answered: ' + JSON.stringify(a?.text ?? null));
      check(`round trip: the asker's answer names the code word ${CODE}, only in the image`, !!a?.text?.includes(CODE), a);
      await pause(2500);
      await p.evaluate(() => { const s = document.querySelector('[data-pane="chat"] [data-chat-scroll]'); if (s) s.scrollTop = s.scrollHeight; });
      await shot(p, 'answered-1440-dark');
      const log = path.join(dir, 'state');
      for (const f of fs.existsSync(log) ? fs.readdirSync(log, { recursive: true }) : []) {
        const full = path.join(log, f);
        if (fs.statSync(full).isFile()) console.log(`--- ${f}\n` + fs.readFileSync(full, 'utf8').slice(-3000));
      }
    }
    await ctx.close();
  }
} catch (e) { results.push(`FAIL ${side}: ${String(e).split('\n')[0]}`); }
await b.close();
srv.kill();
fs.rmSync(dir, { recursive: true, force: true });
if (errors.length) results.push(`FAIL ${side}: page errors ${JSON.stringify(errors.slice(0, 3))}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
