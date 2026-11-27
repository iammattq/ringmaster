#!/usr/bin/env node
// T88 (levain v0.4.0 on the board, D-levain040: no look changes meant). Two sample builds side by side, before and
// after: at 1440 and 402, dark and light, on one held clock (both read the same times): the Work board, Releases, an
// open card dialog with answer buttons (?open=D12), the Work board after the theme toggle (the other mode's look,
// set by the toggle rather than the address), the questions with a late one (?questions=t69: the Questions count in the
// board's amber, ` you`; on the phone under Ideas), and an agent's dialog (eng1's: its time markers). Each scene: both shots, the page's text compared, and a pixel diff (a
// red-on-grey image where any channel differs). Shots and diffs into <out>; PASS/FAIL per scene; exits non-zero on any
// difference. Run by t88-pc.sh: node e2e/t88-compare.mjs <before dist> <after dist> <out>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [beforeDist, afterDist, outArg] = process.argv.slice(2);
if (!beforeDist || !afterDist || !outArg) { console.error('usage: t88-compare.mjs <before dist> <after dist> <out>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
async function serve(dir) {
  const root = path.resolve(dir);
  const server = http.createServer((req, res) => {
    const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}
const builds = { before: await serve(beforeDist), after: await serve(afterDist) };
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
// one moment for every page: the sample's times are moved to "now" at load, so both builds read the same ages
const NOW = Date.parse('2026-11-23T12:00:00Z');
const results = [], errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });

/** One scene in one build: its shot (a path) and its text. */
async function shoot(build, tag, scene, viewport, phone, mode) {
  const ctx = await b.newContext({ viewport, reducedMotion: 'reduce', ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { deviceScaleFactor: 2 }) });
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${build} ${tag} ${scene}: ${e.message}`));
  await p.clock.setFixedTime(NOW);
  const q = scene === 'dialog' ? `?mode=${mode}&open=D12` : scene === 'questions' ? `?mode=${mode}&questions=t69` : `?mode=${mode}`;
  await p.goto(builds[build].url + q, { waitUntil: 'networkidle' }); await pause(1500);
  if (scene === 'releases') {
    if (phone) { await p.getByRole('button', { name: 'More' }).tap(); await pause(500); await p.getByRole('button', { name: /^Releases/ }).first().tap(); }
    else await p.getByRole('tab', { name: /^Releases/ }).first().click();
    await pause(1200);
  }
  // Q68 is asked 6 minutes before the sample's moment; 20 minutes on it is late (15, questionLate). The clock moves on;
  // after a minute levain's live times (RelativeTime, a minute's tick) read it, and the archive opened and closed draws
  // the board again (the before build's times and both builds' late count are worked out as it draws): the amber count
  if (scene === 'questions') {
    await p.clock.setFixedTime(NOW + 20 * 60_000);
    if (phone) { await p.getByRole('button', { name: /^Ideas/ }).tap(); await pause(1200); }
    await pause(61_000);
    const a = p.locator('.archive-link').first();
    for (let i = 0; i < 2; i++) { await (phone ? a.tap() : a.click()); await pause(1000); }
    await p.mouse.move(0, 0); await pause(800);
  }
  if (scene === 'agent') {
    if (phone) { await p.getByRole('button', { name: /^In progress/ }).tap(); await pause(900); }
    const card = p.getByRole('button', { name: /^eng1: / }).first();
    // on its title: the middle of the card is its stage strip, whose tap opens the stages' popover instead
    const title = card.locator('[data-card-title]');
    await (phone ? title.tap() : title.click()); await pause(1500); await p.mouse.move(0, 0);
  }
  if (scene === 'toggle') {
    if (phone) { await p.getByRole('button', { name: 'More' }).tap(); await pause(500); }
    const t = p.getByRole('button', { name: /^(Light|Dark) mode$/ }).first();
    await (phone ? t.tap() : t.click()); await pause(400);
    if (phone) { await p.getByRole('button', { name: 'More' }).tap(); }
    await p.mouse.move(0, 0); await pause(1200);
  }
  const file = `${out}/${tag}-${scene}-${build}.png`;
  await p.screenshot({ path: file, fullPage: scene !== 'dialog' && scene !== 'agent', animations: 'disabled', caret: 'hide' });
  const text = await p.evaluate(() => document.body.innerText);
  const dark = await p.evaluate(() => document.documentElement.classList.contains('dark'));
  // what the scene is there to show: the amber counts, the open dialogs and the times in them
  const shows = await p.evaluate(() => ({ you: document.querySelectorAll('.count.you').length, dialogs: document.querySelectorAll('[role=dialog]').length, times: document.querySelectorAll('[role=dialog] time').length }));
  await ctx.close();
  return { file, text, dark, shows };
}

/** Pixels that differ between two PNGs, counted in a page's canvas; a diff image (red where they differ) beside them. */
async function diff(a, z, file) {
  const p = await b.newPage();
  const res = await p.evaluate(async ([a64, z64]) => {
    const load = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = 'data:image/png;base64,' + src; });
    const [A, Z] = await Promise.all([load(a64), load(z64)]);
    if (A.width !== Z.width || A.height !== Z.height) return { size: `${A.width}x${A.height} vs ${Z.width}x${Z.height}` };
    const px = img => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0); return x.getImageData(0, 0, c.width, c.height); };
    const da = px(A), dz = px(Z);
    const c = document.createElement('canvas'); c.width = A.width; c.height = A.height; const x = c.getContext('2d'); const o = x.createImageData(A.width, A.height);
    let n = 0, box = null;
    for (let i = 0; i < da.data.length; i += 4) {
      const same = da.data[i] === dz.data[i] && da.data[i + 1] === dz.data[i + 1] && da.data[i + 2] === dz.data[i + 2] && da.data[i + 3] === dz.data[i + 3];
      const g = (da.data[i] + da.data[i + 1] + da.data[i + 2]) / 12 + 160;
      if (same) { o.data[i] = o.data[i + 1] = o.data[i + 2] = g; } else {
        n++; o.data[i] = 255; o.data[i + 1] = 0; o.data[i + 2] = 0;
        const X = (i / 4) % A.width, Y = Math.floor(i / 4 / A.width);
        box = box ? { x0: Math.min(box.x0, X), y0: Math.min(box.y0, Y), x1: Math.max(box.x1, X), y1: Math.max(box.y1, Y) } : { x0: X, y0: Y, x1: X, y1: Y };
      }
      o.data[i + 3] = 255;
    }
    x.putImageData(o, 0, 0);
    return { n, total: da.data.length / 4, box, png: n ? c.toDataURL('image/png').split(',')[1] : null };
  }, [fs.readFileSync(a).toString('base64'), fs.readFileSync(z).toString('base64')]);
  await p.close();
  if (res.png) fs.writeFileSync(file, Buffer.from(res.png, 'base64'));
  return res;
}

try {
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
    for (const mode of ['dark', 'light']) {
      const tag = `${label}-${mode}`;
      for (const scene of ['work', 'releases', 'dialog', 'toggle', 'questions', 'agent']) {
        let before, after;
        try { before = await shoot('before', tag, scene, viewport, phone, mode); after = await shoot('after', tag, scene, viewport, phone, mode); }
        catch (e) { results.push(`FAIL ${tag} ${scene}: couldn't take the shots (${String(e.message).split('\n')[0]})`); continue; }
        const d = await diff(before.file, after.file, `${out}/${tag}-${scene}-diff.png`);
        const sameText = before.text === after.text;
        const wantDark = scene === 'toggle' ? mode !== 'dark' : mode === 'dark';
        const where = d.box ? ` in ${d.box.x0},${d.box.y0}–${d.box.x1},${d.box.y1}` : '';
        const s = after.shows;
        const shown = scene === 'questions' ? s.you > 0 : scene === 'agent' ? s.dialogs > 0 && s.times > 0 : true;
        const ok = sameText && d.n === 0 && after.dark === wantDark && before.dark === wantDark && shown;
        results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${scene}: ${d.size ? `sizes differ (${d.size})` : `${d.n} of ${d.total} pixels differ${where}`}; text ${sameText ? 'same' : 'differs'}; mode ${after.dark ? 'dark' : 'light'} (before ${before.dark ? 'dark' : 'light'}); amber counts ${s.you}, dialogs ${s.dialogs}, times in them ${s.times}${shown ? '' : ' (the scene doesn\'t show what it\'s for)'}`);
        if (!sameText) fs.writeFileSync(`${out}/${tag}-${scene}-text.txt`, `--- before\n${before.text}\n--- after\n${after.text}\n`);
      }
    }
  }
} finally { await b.close(); builds.before.server.close(); builds.after.server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
