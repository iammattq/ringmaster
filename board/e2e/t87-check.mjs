#!/usr/bin/env node
// T87's checks (with T91): every dialog fits the screen (header and actions on screen, only the body scrolls), the
// release dialog (layout A, lines whole), Release asking first (Cancel writes nothing), its states, and the Release
// button on the next version in Upcoming. On the sample preview at 1440×900 (mouse) and 402×874 (touch), dark and light:
//   ?unreleased=15&release   the designer's screenshot's case, the release dialog open on load
//   ?unreleased=15           its "Cut" item in Your work; Releases' Upcoming
//   ?long                    a long decide (D90), a long run (R90), a long look-and-decide pair (L91 for D91, T54's stack)
//   (base)                   v0.4.0 planned with B3 and T6 not landed: the cut moves them on
// At 402 the phone's insets are stood in for (--rm-top 99 px: a 59 px inset and T83's 40 px band; --rm-bottom 34 px),
// since headless Chromium has no safe areas. Then a short window, 874×402 (a phone held sideways): the column scrolls
// so the actions can be reached. Shots into <out>/<width>-<mode>-*.png; PASS/FAIL into <out>/results.txt.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't87-out');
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
      const check = (n, ok, info) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}${!ok && info !== undefined ? ' ' + JSON.stringify(info) : ''}`);
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      const tap = l => (phone ? l.tap() : l.click());
      const dialog = p.getByRole('dialog');
      const TOP = phone ? 99 : 0, BOTTOM = phone ? 34 : 0;
      const go = async q => {
        await p.goto(base + `?${q}${q ? '&' : ''}mode=${mode}`, { waitUntil: 'networkidle' });
        if (phone) await p.evaluate(([t, b]) => { document.body.style.setProperty('--rm-top', t + 'px'); document.body.style.setProperty('--rm-bottom', b + 'px'); }, [TOP, BOTTOM]);
        await pause(1400);
      };
      /** Where the open dialog's parts sit: its box, the close button, its body (and whether it scrolls), its actions. */
      const layout = () => dialog.evaluate(d => {
        const r = e => { const b = e?.getBoundingClientRect(); return b ? { top: Math.round(b.top), bottom: Math.round(b.bottom) } : null; };
        const body = d.querySelector('[data-dialog-scroll]'), col = d.firstElementChild;
        const acts = d.querySelector('[data-dialog-actions]') ?? col?.lastElementChild;
        return { dialog: r(d), close: r(d.querySelector('button[aria-label="Close"]')), body: r(body), actions: r(acts),
          scrollH: body?.scrollHeight ?? 0, clientH: body?.clientHeight ?? 0, vh: innerHeight, pageX: document.documentElement.scrollWidth - innerWidth };
      });
      const fits = async (name, long) => {
        const l = await layout();
        const on = (part, bottom = BOTTOM) => !!l[part] && l[part].top >= TOP && l[part].bottom <= l.vh - bottom;
        // on the phone the dialog is levain's bottom sheet (T93): docked to the screen's bottom, its actions above the inset
        check(`${name}: the dialog fits the screen${phone ? ' below the top inset and band, docked to the bottom' : ''} (${l.dialog?.top}–${l.dialog?.bottom} of ${l.vh})`, on('dialog', 0), l);
        check(`${name}: its header (close) and its actions are on screen`, on('close') && on('actions'), l);
        if (long) check(`${name}: its body scrolls inside (${l.scrollH} in ${l.clientH})`, l.scrollH > l.clientH + 40, l);
        await dialog.locator('[data-dialog-scroll]').first().evaluate(e => { e.scrollTop = e.scrollHeight; }).catch(() => {});
        await pause(250);
        const e = await layout();
        check(`${name}: scrolled to its end, the header and actions stay put`, e.close?.top === l.close?.top && e.actions?.bottom === l.actions?.bottom, { l, e });
        return l;
      };
      const showAll = async () => { const s = p.getByRole('button', { name: /^Show all/ }).first(); if (await s.isVisible().catch(() => false)) { await tap(s); await pause(700); } };
      const card = id => p.locator(`[data-stack-card="${id}"]`).first();
      const close = async () => { await p.keyboard.press('Escape'); await pause(800); };

      // 1. the release dialog, the screenshot's case
      await go('unreleased=15&release');
      check('the release dialog opens: Release v0.4.0, minor, 15 changes, since v0.3.1', (await dialog.innerText()).includes('Release v0.4.0') && /minor[\s\S]*15 changes[\s\S]*since v0\.3\.1/.test(await dialog.innerText()));
      await fits('the release dialog', phone);
      await dialog.locator('[data-dialog-scroll]').evaluate(e => { e.scrollTop = 0; }); await pause(200);
      await p.screenshot({ path: `${out}/${tag}-release-top.png` });
      const groups = await dialog.locator('[data-release-group]').evaluateAll(gs => gs.map(g => [g.getAttribute('data-release-group'), g.querySelectorAll('[data-release-line]').length]));
      check('two lists: 13 features, then 2 fixes', JSON.stringify(groups) === JSON.stringify([['feature', 13], ['fix', 2]]), groups);
      const lines = await dialog.locator('[data-release-line]').evaluateAll(ls => ls.map(l => {
        const t = l.firstElementChild, c = l.children[1], tr = t.getBoundingClientRect(), lh = parseFloat(getComputedStyle(t).lineHeight);
        return { whole: t.scrollWidth <= t.clientWidth + 1 && getComputedStyle(t).textOverflow !== 'ellipsis' && getComputedStyle(t).whiteSpace !== 'nowrap',
          rows: Math.round(tr.height / lh), code: c?.textContent ?? '', codeTop: c ? Math.abs(c.getBoundingClientRect().bottom - (tr.top + lh)) : 0, right: c ? Math.abs(c.getBoundingClientRect().right - l.getBoundingClientRect().right) : 0 };
      }));
      check('every line whole: no ellipsis, long lines wrap', lines.every(l => l.whole) && lines.some(l => l.rows > 1), lines.map(l => l.rows));
      check('each task code at the right of its line\'s first row', lines.filter(l => l.code).every(l => l.codeTop < 6 && l.right < 2), lines.filter(l => l.code).map(l => [l.codeTop, l.right]));
      check('the tag command is folded away', (await dialog.locator('[data-release-command] code').count()) === 0);
      await tap(dialog.getByRole('button', { name: 'Show the command' })); await pause(250);
      check('…Show the command opens it, with its copy button', /git -C '\/srv\/sample-app' tag -a v0\.4\.0 main/.test(await dialog.locator('[data-release-command] code').innerText()) && await dialog.getByRole('button', { name: 'Copy the command' }).isVisible());
      await tap(dialog.getByRole('button', { name: 'Hide the command' })); await pause(200);
      const green = await dialog.getByRole('button', { name: 'Release v0.4.0' }).evaluate(e => { const s = getComputedStyle(e); const v = getComputedStyle(document.body).getPropertyValue('--color-success-fg').trim(); const probe = document.createElement('i'); probe.style.color = v; document.body.append(probe); const want = getComputedStyle(probe).color; probe.remove(); return { bg: s.backgroundColor, want }; });
      check(`Release v0.4.0 is green: levain's success colour (${green.bg})`, green.bg === green.want, green);
      // Release asks first; Cancel writes nothing
      await tap(dialog.getByRole('button', { name: 'Release v0.4.0' })); await pause(450);
      const ask = await dialog.locator('[data-release-actions]').innerText();
      check('Release asks first: "Release v0.4.0? This tags it." with Release and Cancel', /Release v0\.4\.0\? This tags it\./.test(ask) && await dialog.getByRole('button', { name: 'Release', exact: true }).isVisible() && await dialog.getByRole('button', { name: 'Cancel' }).isVisible(), ask);
      check('…its Release is green too, and takes the focus', await dialog.getByRole('button', { name: 'Release', exact: true }).evaluate((e, want) => getComputedStyle(e).backgroundColor === want && document.activeElement === e, green.want));
      await fits('the release dialog, asking', false);
      await p.screenshot({ path: `${out}/${tag}-release-confirm.png` });
      await tap(dialog.getByRole('button', { name: 'Cancel' })); await pause(450);
      check('Cancel puts Release v0.4.0 back, and nothing was sent', await dialog.getByRole('button', { name: 'Release v0.4.0' }).isVisible() && !(await dialog.innerText()).includes('Releasing'));
      await close();
      await showAll();
      check('…the Cut item is still in Your work', await card('R-cut-v0.4.0').isVisible());
      // from the Cut item: Release, then Release in the confirm
      await tap(card('R-cut-v0.4.0').locator('[data-card-title]').first()); await pause(1200);
      check('the Cut item opens the release dialog', (await dialog.innerText()).includes('A minor release: 13 features, 2 fixes since v0.3.1.'));
      await tap(dialog.getByRole('button', { name: 'Release v0.4.0' })); await pause(400);
      await tap(dialog.getByRole('button', { name: 'Release', exact: true })); await pause(900);
      const st = await dialog.locator('[data-release-actions]').innerText().catch(() => '');
      check('Release in the confirm: the dialog stays and says "Releasing v0.4.0…"', /Releasing v0\.4\.0…/.test(st) && (await dialog.getByRole('button', { name: /^Release/ }).count()) === 0, st);
      await p.screenshot({ path: `${out}/${tag}-release-releasing.png` });
      await close();
      check('…and the Cut item has left Your work', (await card('R-cut-v0.4.0').count()) === 0);

      // 2. Releases' Upcoming: the next version's Release
      const completed = async () => {
        if (phone) { await tap(p.getByRole('button', { name: 'More' })); await pause(300); await tap(p.getByRole('button', { name: /^Releases/ }).first()); }
        else await p.getByRole('tab', { name: /^Releases/ }).click();
        await pause(900);
      };
      await completed();
      const heads = await p.locator('[data-version]').evaluateAll(hs => hs.map(h => [h.getAttribute('data-version'), !!h.querySelector('[data-release-open]')]));
      check('Upcoming: Release only beside the next version (v0.4.0)', JSON.stringify(heads) === JSON.stringify([['v0.4.0', true], ['v0.5.0', false]]), heads);
      check('…it is green', await p.locator('[data-release-open]').evaluate((e, want) => getComputedStyle(e).backgroundColor === want, green.want));
      await p.screenshot({ path: `${out}/${tag}-upcoming.png` });
      await tap(p.locator('[data-release-open]')); await pause(1200);
      check('…it opens the same release dialog for v0.4.0', (await dialog.innerText()).includes('Release v0.4.0') && (await dialog.locator('[data-release-line]').count()) === 15);
      await close();
      // the base sample: v0.4.0 planned, B3 and T6 not landed
      await go('');
      await completed();
      await tap(p.locator('[data-release-open]')); await pause(1200);
      const moved = await dialog.locator('[data-release-moved]').innerText().catch(() => '');
      check('a planned version is cut at what has landed: 2 lines, B3 and T6 move on to v0.5.0', (await dialog.locator('[data-release-line]').count()) === 2 && /moving on to v0\.5\.0: B3, T6\./.test(moved), moved);
      await fits('the release dialog, cut', false);
      await p.screenshot({ path: `${out}/${tag}-release-cut.png` });
      await tap(dialog.getByRole('button', { name: 'Release v0.4.0' })); await pause(400);
      await tap(dialog.getByRole('button', { name: 'Release', exact: true })); await pause(900);
      await close();
      check('…released: its heading says releasing, its button Releasing…', (await p.locator('[data-version="v0.4.0"]').innerText()).includes('releasing') && (await p.locator('[data-release-open]').innerText()) === 'Releasing…');

      // 2b. a merge lands while the dialog is open, mid-confirm: it stays on what it showed, Release waits for Show what's
      // new, and that starts the confirm over with the new line (the preview's stand-in for a landing: rm-sample-landed)
      await go('unreleased=15&release');
      await tap(dialog.getByRole('button', { name: 'Release v0.4.0' })); await pause(400);
      await p.evaluate(() => window.dispatchEvent(new CustomEvent('rm-sample-landed', { detail: 'PR #60 merged: saved searches can be shared by link (T42)' }))); await pause(700);
      const moved2 = await dialog.locator('[data-release-actions]').innerText().catch(() => '');
      check('a line lands while it is open, mid-confirm: still 15 lines, "More has landed", and no Release until Show what\'s new',
        (await dialog.locator('[data-release-line]').count()) === 15 && /More has landed for v0\.4\.0 since you opened this\./.test(moved2)
        && (await dialog.getByRole('button', { name: /^Release/ }).count()) === 0 && await dialog.getByRole('button', { name: "Show what's new" }).isVisible(), moved2);
      await fits('the release dialog, more landed', false);
      await p.screenshot({ path: `${out}/${tag}-release-more-landed.png` });
      await tap(dialog.getByRole('button', { name: "Show what's new" })); await pause(600);
      check('…Show what\'s new: 16 lines, the new one with its code, and Release v0.4.0 back (the confirm started over)',
        (await dialog.locator('[data-release-line]').count()) === 16 && (await dialog.innerText()).includes('Saved searches can be shared by link')
        && await dialog.getByRole('button', { name: 'Release v0.4.0' }).isVisible() && !(await dialog.innerText()).includes('This tags it'));
      await close();

      // 3. a long decide and a long run, and an idea
      await go('long');
      await showAll();
      for (const [id, name] of [['D90', 'the long decide'], ['R90', 'the long run'], ['L91', 'the long pair (look, then decide)']]) {
        await tap(card(id).locator('[data-card-title]').first()); await pause(1200);
        await fits(name, true);
        await dialog.locator('[data-dialog-scroll]').evaluate(e => { e.scrollTop = 0; }); await pause(200);
        await p.screenshot({ path: `${out}/${tag}-${id}.png` });
        if (id === 'L91') {
          // the pair's second step, in front of the stack: it fits too
          await tap(dialog.getByRole('button', { name: 'Good' })); await pause(200);
          await tap(dialog.getByRole('button', { name: 'Next' })); await pause(1200);
          check('the pair\'s Next brings its decide to the front', (await dialog.innerText()).includes('D91'));
          await fits('the long pair\'s decide', true);
          await p.screenshot({ path: `${out}/${tag}-${id}-decide.png` });
        }
        await close();
      }
      check('no page scrolls sideways', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await ctx.close();
    }
  }
  // 4. a short window (a phone held sideways, 874×402): too short for the header, the body and the actions at once, the
  // dialog's column scrolls, so the actions can always be reached (the pair's decide step and the release dialog)
  for (const mode of ['dark', 'light']) {
    const tag = `874x402-${mode}`;
    const check = (n, ok, info) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}${!ok && info !== undefined ? ' ' + JSON.stringify(info) : ''}`);
    const ctx = await b.newContext({ viewport: { width: 874, height: 402 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
    const dialog = p.getByRole('dialog');
    /** Scrolls the dialog's column to its end; then where the actions, the body and the dialog sit. */
    const reach = async () => {
      await dialog.evaluate(d => { const col = [...d.children].find(c => !c.hasAttribute('data-stack-surface')); col.scrollTop = col.scrollHeight; });
      await pause(300);
      return dialog.evaluate(d => {
        const r = e => { const b = e.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom) }; };
        const col = [...d.children].find(c => !c.hasAttribute('data-stack-surface'));
        return { dialog: r(d), actions: r(d.querySelector('[data-dialog-actions]')), body: r(d.querySelector('[data-dialog-scroll]')), vh: innerHeight, colScrolls: col.scrollHeight > col.clientHeight + 1 };
      });
    };
    await p.goto(base + `?long&mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1400);
    const s = p.getByRole('button', { name: /^Show all/ }).first(); if (await s.isVisible().catch(() => false)) { await s.tap(); await pause(700); }
    await p.locator('[data-stack-card="L91"] [data-card-title]').first().tap(); await pause(1200);
    await dialog.getByRole('button', { name: 'Good' }).tap(); await pause(200);
    await dialog.getByRole('button', { name: 'Next' }).tap(); await pause(1200);
    let l = await reach();
    check(`the pair's decide fits the window (${l.dialog.top}–${l.dialog.bottom} of ${l.vh}) and its column scrolls`, l.dialog.top >= 0 && l.dialog.bottom <= l.vh && l.colScrolls, l);
    check('…scrolled to its end, the actions are all on screen, Send reachable', l.actions.top >= l.dialog.top && l.actions.bottom <= l.dialog.bottom && await dialog.getByRole('button', { name: 'Send', exact: true }).isVisible(), l);
    check(`…and some of the body still shows (${l.body.bottom - l.body.top} px)`, l.body.bottom - l.body.top >= 40, l);
    await p.screenshot({ path: `${out}/${tag}-pair-decide.png` });
    await p.goto(base + `?unreleased=15&release&mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1400);
    l = await reach();
    check('the release dialog: scrolled to its end, Release v0.4.0 is on screen', l.dialog.bottom <= l.vh && l.actions.bottom <= l.dialog.bottom && await dialog.getByRole('button', { name: 'Release v0.4.0' }).isVisible(), l);
    await p.screenshot({ path: `${out}/${tag}-release.png` });
    await ctx.close();
  }
} finally { await b.close(); server.close(); }
fs.writeFileSync(`${out}/results.txt`, [...results, ...errors.map(e => 'ERROR ' + e)].join('\n') + '\n');
const fails = results.filter(r => r.startsWith('FAIL'));
console.log(results.join('\n'));
if (errors.length) console.log(errors.join('\n'));
console.log(`t87-check: ${results.length - fails.length} passed, ${fails.length} failed, ${errors.length} page errors`);
process.exit(fails.length || errors.length ? 1 : 0);
