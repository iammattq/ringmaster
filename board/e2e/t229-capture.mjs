#!/usr/bin/env node
// T229: a screen recording on an idea. On the fixture server (the real server's upload rules, core/board/actions.mjs),
// at 1440 x 900 and 402 x 874 (touch), light and dark: New idea, an image and (after only) an H.264 recording picked
// with the file input; the dialog; Add; the idea's card; its dialog again, the recording's thumbnail with its length;
// a tap plays it (a new tab on desktop, the viewer over the dialog on the phone); then an iPhone-style HEVC .mov, which
// this Chromium can't decode: its thumbnail reads "Plays on the phone". Main takes no recording: its frames show the
// image alone (the before of each pair).
//   node e2e/t229-capture.mjs <base url> <out> <before|after>
// Frames into <out>: dialog-<at>-<tag>.png, card-<at>-<tag>.png, reopened-<at>-<tag>.png and (after only)
// play-<at>-after.png, cantplay-<at>-after.png. PASS/FAIL lines; exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t229-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname), clips = path.join(here, '..', '..', 'test', 'fixtures', 't229');
const IMAGE = { name: 'screen.jpg', mimeType: 'image/jpeg', buffer: fs.readFileSync(path.join(here, 'fixture', 'screenshot.jpg')) };
const CLIP = { name: 'glitch.mp4', mimeType: 'video/mp4', buffer: fs.readFileSync(path.join(clips, 'clip.mp4')) };
const HEVC = { name: 'iphone.mov', mimeType: 'video/quicktime', buffer: fs.readFileSync(path.join(clips, 'hevc.mov')) };

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const STILL = '*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }';
const results = [], errors = [];

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [at, w, h, phone, mode] of [['1440-light', 1440, 900, false, 'light'], ['1440-dark', 1440, 900, false, 'dark'], ['402-light', 402, 874, true, 'light'], ['402-dark', 402, 874, true, 'dark']]) {
    const check = (n, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${at}: ${n}${ok || got === undefined ? '' : ' (got ' + JSON.stringify(got).slice(0, 300) + ')'}`);
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: mode, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage();
    try {
    p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
    const tap = async l => { if (phone) await l.tap(); else await l.click(); };
    const dialog = p.getByRole('dialog').last();
    const alertText = async () => ((await dialog.getByRole('alert').count()) ? (await dialog.getByRole('alert').innerText()) : '');
    const TEXT = `The menu flickers on open (${at})`;
    const lengthShown = () => p.waitForFunction(() => !!document.querySelector('[role="dialog"] [data-video-length]'), null, { timeout: 5000 }).then(() => true, () => false);

    await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await p.addStyleTag({ content: STILL }); await pause(1300);
    await tap(p.getByRole('button', { name: /^New idea/ }).filter({ visible: true }).first()); await pause(1000);
    await dialog.getByLabel('Idea').fill(TEXT);
    if (tag === 'after') check('the idea dialog offers "Add image or video"', (await dialog.getByRole('button', { name: 'Add image or video' }).count()) === 1, null);
    await dialog.locator('input[type="file"]').setInputFiles(tag === 'after' ? [IMAGE, CLIP] : [IMAGE]); await pause(1500);
    await p.evaluate(() => document.activeElement?.blur());
    const note = await alertText();
    check('no refusal', note === '', note);
    if (tag === 'after') {
      check('the image and the recording attach', (await dialog.locator('ul[aria-label="Images"] > li').count()) === 2, await dialog.locator('ul[aria-label="Images"] > li').count());
      check("the recording's thumbnail shows its length", await lengthShown(), null);
      check('…0:02', (await dialog.locator('[data-video-length]').innerText().catch(() => '')) === '0:02', await dialog.locator('[data-video-length]').innerText().catch(() => ''));
      check('…and draws its first frame', await dialog.locator('[data-video-thumb] video').evaluate(v => v.readyState >= 2 && v.videoWidth === 160).catch(() => false), null);
    }
    await pause(300);
    await p.screenshot({ path: `${out}/dialog-${at}-${tag}.png` });

    await dialog.getByRole('button', { name: 'Add', exact: true }).click(); await pause(1300);
    const card = p.locator('[role="list"][aria-label="Ideas"] > [role="listitem"]', { hasText: TEXT }).first();
    await card.scrollIntoViewIfNeeded(); await pause(300);
    const cardText = await card.innerText();
    check(`the card says "${tag === 'after' ? '1 image, 1 recording' : '1 image'}"`, cardText.includes(tag === 'after' ? '1 image, 1 recording' : '1 image'), cardText);
    await card.screenshot({ path: `${out}/card-${at}-${tag}.png` });

    await tap(card.locator('[data-card-title]')); await pause(1100);
    if (tag === 'after') {
      const todo = (await (await fetch(base + 'api/state')).json()).todo.find(t => t.text === TEXT);
      check('the idea keeps the image and the .mp4', todo?.images?.length === 2 && /\.jpg$/.test(todo.images[0]) && /^attachments\/[a-z0-9-]+\.mp4$/.test(todo.images[1]), todo?.images);
      check("its dialog shows the recording's length again", await lengthShown(), null);
    }
    await pause(300);
    await p.screenshot({ path: `${out}/reopened-${at}-${tag}.png` });

    if (tag === 'after') {
      const thumb = dialog.locator('[data-video-thumb]').locator('xpath=..');
      if (phone) {
        await tap(thumb); await pause(1500);
        const viewer = p.locator('[data-video-viewer] video');
        check('a tap plays it in the viewer over the dialog', (await viewer.count()) === 1 && await viewer.evaluate(v => !v.paused || v.ended || v.currentTime > 0), null);
        await viewer.evaluate(v => { v.pause(); v.currentTime = 1; }); await pause(600);
        await p.screenshot({ path: `${out}/play-${at}-after.png` });
        await tap(p.getByRole('button', { name: 'Close' }).last()); await pause(800);
        check('closing the viewer leaves the dialog open', (await p.locator('[data-video-viewer]').count()) === 0 && (await p.getByRole('dialog').count()) >= 1, null);
      } else {
        check('the thumbnail opens in a new tab', (await thumb.getAttribute('target')) === '_blank', null);
        const [tab] = await Promise.all([ctx.waitForEvent('page'), thumb.click()]);
        await tab.waitForLoadState('load'); await pause(1500);
        check('the new tab plays the clip', await tab.evaluate(() => { const v = document.querySelector('video'); return !!v && v.videoWidth === 160; }).catch(() => false), tab.url());
        await tab.screenshot({ path: `${out}/play-${at}-after.png` });
        await tab.close();
      }
      await p.keyboard.press('Escape'); await pause(800);

      // an iPhone's HEVC .mov: this Chromium can't decode it (D-T229hevc: no converter)
      const T2 = `Swipe glitch from the phone (${at})`;
      await tap(p.getByRole('button', { name: /^New idea/ }).filter({ visible: true }).first()); await pause(1000);
      await dialog.getByLabel('Idea').fill(T2);
      await dialog.locator('input[type="file"]').setInputFiles([HEVC]); await pause(2000);
      await p.evaluate(() => document.activeElement?.blur());
      check('an HEVC .mov attaches', (await alertText()) === '' && (await dialog.locator('[data-video-thumb]').count()) === 1, await alertText());
      const cant = await p.waitForFunction(() => document.querySelector('[role="dialog"] [data-video-thumb="cant-play"]'), null, { timeout: 5000 }).then(() => true, () => false);
      check('…its thumbnail reads "Plays on the phone"', cant && (await dialog.locator('[data-video-thumb]').innerText()).includes('Plays on the phone'), null);
      await pause(300);
      await p.screenshot({ path: `${out}/cantplay-${at}-after.png` });
    }
    } catch (e) {
      check(`ran through (${e.message.split('\n')[0]})`, false);
      await p.screenshot({ path: `${out}/failed-${at}-${tag}.png` }).catch(() => {});
    }
    await ctx.close();
  }
  results.push(`${errors.length ? 'FAIL' : 'PASS'} ${tag}: no page errors${errors.length ? ' (' + errors.join('; ').slice(0, 300) + ')' : ''}`);
} finally { await b.close(); }
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
