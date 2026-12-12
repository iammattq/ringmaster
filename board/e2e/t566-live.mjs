#!/usr/bin/env node
// T566's dry run: the real board server (core/board/server.mjs, this tree) and the built page, one stand-in root per
// registered project (`t566-pc.sh` makes them). For each project, in headless Chromium: open the board on it, New task
// with Fable picked, Queue; the card must land in that project's next.json as the designer's (modelBy: designer). Then
// the same task posted as a curl would (the board's Origin, no key) must be refused with FABLE_ON_BOARD's words, and one
// without a model must go. One capture per project, the card in Queued.
//   node e2e/t566-live.mjs <base url> <out> <name>=<data dir> …
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { openAdd, sendOf } from './add-menu.mjs';
import { FABLE_ON_BOARD } from '../../core/board/actions.mjs';

const [baseArg, outArg, ...pairs] = process.argv.slice(2);
if (!baseArg || !outArg || !pairs.length) { console.error('usage: t566-live.mjs <base url> <out> <name>=<data dir> …'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/';
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${n}`);
const queued = dir => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'next.json'), 'utf8')); } catch { return []; } };
const origin = new URL(base).origin;
const post = (name, body) => fetch(`${base}api/action?project=${encodeURIComponent(name)}`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const pair of pairs) {
    const [name, dir] = pair.split('=');
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark', reducedMotion: 'reduce' });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
    const keyed = [];
    p.on('request', r => { if (r.url().includes('/api/action') && r.method() === 'POST') keyed.push(!!r.headers()['x-board-key']); });
    await p.goto(`${base}?project=${encodeURIComponent(name)}`, { waitUntil: 'networkidle' });
    await p.waitForFunction(() => { const s = document.getElementById('rm-startup'); if (!s) return true; const c = getComputedStyle(s); return s.hidden || c.display === 'none' || c.visibility === 'hidden' || c.opacity === '0'; }, null, { timeout: 20000 }).catch(() => {});
    await pause(1500);
    const text = `T566 dry run on ${name}: Fable from New task`;
    const form = await openAdd(p, 'task');
    await p.locator('#add-task-text').fill(text);
    await form.locator('[data-task-pick-trigger]').click();
    await pause(400);
    await p.locator('[data-task-pick-popover] [data-pick-model="fable"]').click();
    await pause(300);
    // the picker stays open after a pick: its trigger closes it, uncovering Queue
    if (await p.locator('[data-task-pick-popover]').isVisible()) { await form.locator('[data-task-pick-trigger]').click(); await pause(400); }
    await sendOf(p, 'task').click();
    let card;
    for (let i = 0; i < 30 && !card; i++) { await pause(200); card = queued(dir).find(x => x.text === text); }
    check(`${name}: the page's New task with Fable lands as the designer's (${JSON.stringify(card && { model: card.model, modelBy: card.modelBy })})`, card?.model === 'fable' && card?.modelBy === 'designer');
    check(`${name}: the page's action carried its key`, keyed.length > 0 && keyed.every(Boolean));
    await pause(800);
    await p.screenshot({ path: `${out}/${name}-new-task-fable.png` });
    const refused = await post(name, { kind: 'task', text: 'curl-style, Fable', model: 'fable' });
    check(`${name}: a curl-style post with no key is refused with FABLE_ON_BOARD`, refused.ok === false && refused.error === FABLE_ON_BOARD);
    const plain = await post(name, { kind: 'task', text: 'curl-style, no model' });
    check(`${name}: a task with no model still goes`, plain.ok === true && queued(dir).some(x => x.text === 'curl-style, no model' && !x.model));
    await ctx.close();
  }
} finally { await b.close(); }
console.log([...results, ...errors.map(e => 'ERROR ' + e)].join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
