#!/usr/bin/env node
// T60: no text box on the phone is under 16 px, so focusing one never zooms the page (iOS Safari zooms into a focused
// box under 16 px). On the sample preview with ?questions, AFTER this branch's build, BEFORE main's. Every text box
// reachable on the board: the + window's Task and Ask tabs, each stack card's dialog (the decides, the look, the run: their
// notes and comment boxes), the Workers popover. At 402 (touch: pointer coarse) each must compute to 16 px or more and
// keep its height (± 2 px) against main; at 1440 (mouse) each must compute exactly as main's (desktop unchanged).
// Range, checkbox, file and button inputs never zoom and are listed, not sized. PASS/FAIL per check; captures of Add task,
// the D12 decide and Ask at 402, dark and light, after and before, into <out>/<dialog>-<mode>-<after|before>.png.
// On the PC (a browser), through t60.sh:  node e2e/t60-check.mjs <out> <after dist> <before dist>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { openAdd, closeAdd } from './add-menu.mjs';
import { show } from './flow-lib.mjs';

const [outArg, afterDir, beforeDir] = process.argv.slice(2);
if (!beforeDir) { console.error('usage: t60-check.mjs <out> <after dist> <before dist>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
// each on a free port from the OS, so two runs at once don't collide (D282)
const serve = (dist) => new Promise(ok => {
  const root = path.resolve(dist);
  const s = http.createServer((req, res) => {
    const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  });
  s.listen(0, '127.0.0.1', () => ok(s));
});
const servers = { after: await serve(afterDir), before: await serve(beforeDir) };
const base = k => `http://127.0.0.1:${servers[k].address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const STACK = ['D12', 'D13', 'L7', 'R4'];
const CAPTURE = new Set(['Add task', 'D12', 'Ask a question']);
// T541: the startup page (#rm-startup, T185) covers the board for up to ~5 s; a tap by position before then lands on it
// (T611: the + was tapped there, so the Task tab never showed)
const startup = page => page.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {}).then(() => show(page, 'Kanban')); // T848: the board opens on the Flow map

// every input, textarea and select in scope: its type, whether it can zoom (a text box), its computed size and height
const measure = scope => scope.evaluate(root => [...root.querySelectorAll('input, textarea, select')].map(e => {
  const type = e.tagName === 'INPUT' ? (e.getAttribute('type') || 'text') : e.tagName.toLowerCase();
  const cs = getComputedStyle(e);
  return { id: e.id || e.getAttribute('aria-label') || e.name || type, type, text: !['range', 'checkbox', 'radio', 'file', 'color', 'button', 'submit', 'reset', 'image', 'hidden'].includes(type),
    fontSize: parseFloat(cs.fontSize), lineHeight: cs.lineHeight, height: Math.round(e.getBoundingClientRect().height * 10) / 10 };
}));

const b = await chromium.launch({ executablePath: exe, headless: true });
// per width and mode: { after: { place: boxes }, before: { place: boxes } }
try {
  for (const [label, viewport, phone] of [['phone', { width: 402, height: 874 }, true], ['desktop', { width: 1440, height: 900 }, false]]) {
    for (const mode of ['dark', 'light']) {
      const got = {};
      for (const kind of ['after', 'before']) {
        const seen = got[kind] = {};
        const ctx = await b.newContext({ viewport, deviceScaleFactor: phone ? 3 : 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
        const p = await ctx.newPage();
        const errors = []; p.on('pageerror', e => errors.push(e.message));
        const tap = async l => { await l.scrollIntoViewIfNeeded(); const r = await l.boundingBox(); const x = r.x + r.width / 2, y = r.y + r.height / 2; return phone ? p.touchscreen.tap(x, y) : p.mouse.click(x, y); };
        const dialog = p.getByRole('dialog');
        const close = async () => { for (let i = 0; i < 3 && await dialog.count(); i++) { await p.keyboard.press('Escape'); await pause(700); } };
        const record = async (place, scope) => {
          seen[place] = (await scope.count()) ? await measure(scope.first()) : null;
          // the decide's box with a line typed in, so its capture shows the text's size (after measuring: height unchanged)
          if (phone && place === 'D12' && seen[place]) { await scope.first().locator('textarea').first().fill('Ink, but only on the settings pages'); await pause(200); }
          if (phone && CAPTURE.has(place)) await p.screenshot({ path: `${out}/${place.replaceAll(' ', '-').toLowerCase()}-${mode}-${kind}.png` });
        };
        await p.goto(base(kind) + `?questions&mode=${mode}`, { waitUntil: 'networkidle' }); await startup(p); await pause(1400);
        if (kind === 'after') results.push(`${(await p.evaluate(() => matchMedia('(pointer: coarse)').matches)) === phone ? 'PASS' : 'FAIL'} ${label} ${mode}: pointer is ${phone ? 'coarse' : 'fine'}`);
        await record('page', p.locator('body'));

        // the add menu's New idea and New question (T259; were the Add idea and Ask a question dialogs); the + is on every
        // column, so no column is picked first (T590: the phone's Ideas column went with the old shape)
        await record('Add task', await openAdd(p, 'task', tap)); await closeAdd(p);
        await record('Ask a question', await openAdd(p, 'question', tap)); await closeAdd(p);
        // each stack card's dialog, with the stack fanned out (Show all) so every card can be tapped
        const all = p.getByRole('button', { name: /^Show all/ });
        if (await all.count()) { await tap(all.first()); await pause(1200); }
        for (const id of STACK) {
          const card = p.locator(`[data-stack-card="${id}"]`).first();
          if (!(await card.count())) { seen[id] = null; continue; }
          await tap(card.locator('[data-card-title]').first()); await pause(1200);
          await record(id, dialog); await close();
        }
        // the Workers popover: its button ends In progress's head (T149); on the phone that column shows once its pill is
        // picked (T611: the phone's Project view shows one column at a time, [data-pill])
        if (phone) { const pill = p.locator('[data-pill]', { hasText: 'In progress' }); if (await pill.count()) { await tap(pill.first()); await pause(900); } }
        const workers = p.locator('section[aria-label="In progress"] > header button[aria-label="Workers"]');
        if (await workers.count()) { await tap(workers.first()); await pause(900); await record('Workers', p.getByRole('dialog', { name: 'Workers' })); await p.keyboard.press('Escape'); await pause(500); }
        else results.push(`FAIL ${label} ${mode}: the Workers button is missing from In progress's head`);
        if (kind === 'after') results.push(`${errors.length ? 'FAIL' : 'PASS'} ${label} ${mode}: no page errors${errors.length ? ' (' + errors.join('; ').slice(0, 200) + ')' : ''}`);
        await ctx.close();
      }

      // the checks, on AFTER, against BEFORE
      for (const [place, boxes] of Object.entries(got.after)) {
        const check = (n, ok, detail) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} ${mode}: ${place}: ${n}${detail ? ' (' + detail + ')' : ''}`);
        if (place !== 'page' && !boxes) { check('reached', false, 'no dialog opened'); continue; }
        if (!boxes) continue;
        const before = got.before[place] ?? [];
        const show = list => list.map(x => `${x.id} ${x.type} ${x.fontSize}px/${x.lineHeight} h${x.height}`).join('; ') || 'none';
        const others = boxes.filter(x => !x.text);
        if (others.length) results.push(`INFO ${label} ${mode}: ${place}: not text boxes, not sized: ${show(others)}`);
        const text = boxes.filter(x => x.text);
        if (place !== 'page' && place !== 'Workers' && !text.length) { check('has a text box', false, show(boxes)); continue; }
        if (!text.length) continue;
        if (phone) {
          check('every text box 16 px or more', text.every(x => x.fontSize >= 16), `after ${show(text)}; before ${show(before.filter(x => x.text))}`);
          check('each keeps its height (± 2 px) against main', text.every(x => { const o = before.find(y => y.id === x.id); return o && Math.abs(o.height - x.height) <= 2; }),
            text.map(x => `${x.id} ${before.find(y => y.id === x.id)?.height ?? '-'} → ${x.height}`).join(', '));
        } else {
          check('desktop unchanged: each text box computes as main\'s', text.every(x => { const o = before.find(y => y.id === x.id); return o && o.fontSize === x.fontSize && o.lineHeight === x.lineHeight && o.height === x.height; }),
            `after ${show(text)}; before ${show(before.filter(x => x.text))}`);
        }
      }
    }
  }
} finally { await b.close(); servers.after.close(); servers.before.close(); }
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
