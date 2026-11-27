#!/usr/bin/env node
// T134 (Queued's divider only when it divides): the same board state before and after, side by side, and the drag's
// frames. Two sample builds (the before one is main before T134 with this branch's fixture copied in, so both draw the same
// facts), on one held clock: desktop 1440 and the phone at 402, dark and light, with T7 sent back to Ideas so New is empty
// (before: the empty New's gap and hairline; after: none) and the sample as it is (New with T7: both draw the hairline).
// Each scene: both shots and a side-by-side image (before left, after right) into <out>. Then, on the after build at
// 1440 in both modes, motion on: frames of Queued and Ideas while an idea is dragged over Queued (New opens, the drop
// box), back over Ideas (it goes) and over again to drop (it lands in New), into <out>/frames-<mode>/NN-<step>.png, and a
// contact sheet of them, <out>/frames-<mode>.png; then (2), Queue pressed on an Ideas card with New empty, desktop, into
// <out>/queue-frames-<mode>(.png); then the phone's arrival (Queue from the idea's dialog) the same way.
// The page's errors fail it.
// Run by t134-pc.sh: node e2e/t134-capture.mjs <before dist> <after dist> <out>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [beforeDist, afterDist, outArg] = process.argv.slice(2);
if (!beforeDist || !afterDist || !outArg) { console.error('usage: t134-capture.mjs <before dist> <after dist> <out>'); process.exit(2); }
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
const only = (process.env.T134_SHOTS ?? '').split(',').filter(Boolean);
const NOW = Date.parse('2026-11-24T12:00:00Z');
const results = [], errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });

/** Sends T7 back to Ideas (its dialog's Back to Ideas), so Queued's New is empty. */
async function emptyNew(p, phone) {
  if (phone) { await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(900); }
  const card = p.locator('section[aria-label="Queued"] [data-id="T7"]').first();
  await (phone ? card.tap() : card.click()); await pause(1100);
  const back = p.getByRole('dialog').getByRole('button', { name: 'Back to Ideas' });
  await (phone ? back.tap() : back.click()); await pause(1400);
}

/** One scene in one build: its shot's path. */
async function shoot(build, tag, viewport, phone, mode, empty) {
  const ctx = await b.newContext({ viewport, reducedMotion: 'reduce', ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { deviceScaleFactor: 2 }) });
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${build} ${tag}: ${e.message}`));
  await p.clock.setFixedTime(NOW);
  await p.goto(builds[build].url + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
  if (empty) await emptyNew(p, phone);
  else if (phone) { await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(900); }
  await p.mouse.move(0, 0); await pause(300);
  const file = `${out}/${tag}-${build}.png`;
  await p.locator('section[aria-label="Queued"]').screenshot({ path: file, animations: 'disabled', caret: 'hide' });
  await ctx.close();
  return file;
}

/** Frames into <dir>: `snap(step)` takes one of the clip, numbered. */
function framer(p, dir, clip) {
  fs.mkdirSync(dir, { recursive: true });
  let n = 0; const files = [];
  return { files, snap: async step => { const f = `${dir}/${String(++n).padStart(2, '0')}-${step}.png`; await p.screenshot({ path: f, clip: await clip() }); files.push([f, step]); } };
}

/** A contact sheet of frames, in rows of `per`, each labelled: one PNG. */
async function sheet(files, file, mode, per = 6) {
  const p = await b.newPage({ viewport: { width: 400, height: 300 } });
  const img = f => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
  const [fg, bg] = mode === 'dark' ? ['#ddd', '#111'] : ['#222', '#f4f4f4'];
  await p.setContent(`<body style="margin:0;background:${bg};color:${fg};font:600 18px system-ui"><div id="w" style="display:grid;grid-template-columns:repeat(${per},max-content);gap:16px;padding:16px;width:max-content">
    ${files.map(([f, step], i) => `<figure style="margin:0"><figcaption style="margin-bottom:6px">${i + 1}. ${step}</figcaption><img src="${img(f)}" style="width:420px"></figure>`).join('')}</div></body>`);
  await p.waitForFunction(() => [...document.images].every(i => i.complete));
  await p.locator('#w').screenshot({ path: file });
  await p.close();
}

/** The drag, motion on, after build, desktop 1440: frames as an idea goes over Queued, back, over again and drops. */
async function dragFrames(mode) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`frames ${mode}: ${e.message}`));
  await p.clock.setFixedTime(NOW);
  await p.goto(builds.after.url + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
  await emptyNew(p, false);
  const ideas = p.locator('section[aria-label="Ideas"]'), q = p.locator('section[aria-label="Queued"]');
  const clip = async () => { const a = await ideas.boundingBox(), z = await q.boundingBox(); return { x: a.x - 8, y: a.y - 8, width: z.x + z.width - a.x + 16, height: Math.min(560, Math.max(a.height, z.height) + 16) }; };
  const f = framer(p, `${out}/frames-${mode}`, clip);
  const idea = p.getByRole('list', { name: 'Ideas' }).locator('[role="listitem"]').first();
  const ib = await idea.boundingBox(), qb = await q.boundingBox();
  const from = { x: ib.x + ib.width / 2, y: ib.y + 20 }, over = { x: qb.x + qb.width / 2, y: qb.y + 70 };
  const glide = async (a, z, n = 12) => { for (let i = 1; i <= n; i++) { await p.mouse.move(a.x + (z.x - a.x) * i / n, a.y + (z.y - a.y) * i / n); await pause(16); } };
  const watch = async (step, n = 5) => { for (let i = 0; i < n; i++) await f.snap(step); };
  await f.snap('rest');
  await p.mouse.move(from.x, from.y); await p.mouse.down(); await glide(from, { x: from.x + 20, y: from.y + 10 }, 3); await f.snap('lifted');
  await glide({ x: from.x + 20, y: from.y + 10 }, over); await watch('over Queued');
  await pause(500); await f.snap('over, settled');
  await glide(over, from); await watch('back over Ideas');
  await pause(500); await f.snap('back, settled');
  await glide(from, over); await pause(600);
  const nb = await q.locator('[role="list"][aria-label="New"]').boundingBox();
  await glide(over, { x: nb.x + nb.width / 2, y: nb.y + nb.height / 2 }, 4); await pause(200); await f.snap('over the drop box');
  await p.mouse.up(); await watch('dropped', 4);
  await pause(800); await f.snap('landed');
  await ctx.close();
  await sheet(f.files, `${out}/frames-${mode}.png`, mode);
}

/** (2), the arrival, motion on, after build, desktop 1440: New empty and Briefed with cards, Queue pressed on an Ideas
 *  card; frames as New's label, the hairline and Briefed's label grow in (height and opacity) and the card lands. */
async function queueFrames(mode) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`queue frames ${mode}: ${e.message}`));
  await p.clock.setFixedTime(NOW);
  await p.goto(builds.after.url + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
  await emptyNew(p, false);
  const ideas = p.locator('section[aria-label="Ideas"]'), q = p.locator('section[aria-label="Queued"]');
  const clip = async () => { const a = await ideas.boundingBox(), z = await q.boundingBox(); return { x: a.x - 8, y: a.y - 8, width: z.x + z.width - a.x + 16, height: 420 }; };
  const f = framer(p, `${out}/queue-frames-${mode}`, clip);
  const card = p.getByRole('list', { name: 'Ideas' }).locator('[role="listitem"]').first();
  await card.hover(); await pause(400);
  await f.snap('rest, New empty');
  await card.getByRole('button', { name: 'Queue', exact: true }).click();
  for (let i = 0; i < 10; i++) await f.snap('Queue pressed');
  await pause(800); await f.snap('settled');
  await ctx.close();
  await sheet(f.files, `${out}/queue-frames-${mode}.png`, mode);
}

/** The phone's arrival, motion on, after build: Queue from an idea's dialog, then New comes in. */
async function phoneFrames(mode) {
  const ctx = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`phone frames ${mode}: ${e.message}`));
  await p.clock.setFixedTime(NOW);
  await p.goto(builds.after.url + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
  await emptyNew(p, true);
  await p.getByRole('button', { name: /^Ideas/ }).tap(); await pause(900);
  await p.getByRole('list', { name: 'Ideas' }).locator('[data-id]').first().tap(); await pause(1100);
  await p.getByRole('dialog').getByRole('button', { name: 'Queue', exact: true }).click(); await pause(1300);
  const q = p.locator('section[aria-label="Queued"]');
  await p.getByRole('button', { name: /^Queued/ }).tap();
  const f = framer(p, `${out}/phone-frames-${mode}`, async () => { const z = await q.boundingBox(); return { x: 0, y: Math.max(0, z.y - 8), width: 402, height: Math.min(520, z.height + 16) }; });
  for (let i = 0; i < 8; i++) await f.snap('arriving');
  await pause(800); await f.snap('settled');
  await ctx.close();
  await sheet(f.files, `${out}/phone-frames-${mode}.png`, mode, 5);
}

/** Before and after side by side, labelled, on the mode's ground: one PNG. */
async function sideBySide(beforeFile, afterFile, file, mode) {
  const p = await b.newPage({ viewport: { width: 400, height: 300 } });
  const img = f => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
  const [fg, bg] = mode === 'dark' ? ['#ddd', '#111'] : ['#222', '#f4f4f4'];
  await p.setContent(`<body style="margin:0;background:${bg};color:${fg};font:600 28px system-ui"><div id="w" style="display:flex;gap:40px;padding:24px;align-items:flex-start;width:max-content">
    <figure style="margin:0"><figcaption style="margin-bottom:12px">Before</figcaption><img src="${img(beforeFile)}"></figure>
    <figure style="margin:0"><figcaption style="margin-bottom:12px">After (T134)</figcaption><img src="${img(afterFile)}"></figure></div></body>`);
  await p.waitForFunction(() => [...document.images].every(i => i.complete));
  await p.locator('#w').screenshot({ path: file });
  await p.close();
}

try {
  const shapes = [['desktop1440', { width: 1440, height: 900 }, false], ['phone402', { width: 402, height: 874 }, true]];
  for (const [label, viewport, phone] of shapes) {
    for (const mode of ['dark', 'light']) {
      for (const [state, empty] of [['new-empty', true], ['sample', false]]) {
        const tag = `${label}-${mode}-${state}`;
        if (only.length && !only.includes(tag)) continue;
        try {
          const before = await shoot('before', tag, viewport, phone, mode, empty), after = await shoot('after', tag, viewport, phone, mode, empty);
          await sideBySide(before, after, `${out}/${tag}-side.png`, mode);
          results.push(`PASS ${tag}: ${tag}-side.png`);
        } catch (e) { results.push(`FAIL ${tag}: couldn't take the shots (${String(e.message).split('\n')[0]})`); }
      }
    }
  }
  for (const mode of ['dark', 'light']) {
    try { await dragFrames(mode); results.push(`PASS drag frames ${mode}: frames-${mode}.png`); } catch (e) { results.push(`FAIL drag frames ${mode}: ${String(e.message).split('\n')[0]}`); }
    try { await queueFrames(mode); results.push(`PASS queue frames ${mode}: queue-frames-${mode}.png`); } catch (e) { results.push(`FAIL queue frames ${mode}: ${String(e.message).split('\n')[0]}`); }
    try { await phoneFrames(mode); results.push(`PASS phone frames ${mode}: phone-frames-${mode}.png`); } catch (e) { results.push(`FAIL phone frames ${mode}: ${String(e.message).split('\n')[0]}`); }
  }
} finally { await b.close(); builds.before.server.close(); builds.after.server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
