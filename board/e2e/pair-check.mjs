#!/usr/bin/env node
// T36: a visual decision, its look pinned over its decide (fixture/pair.json: L8 `for` D14). Desktop and phone, each on
// a fresh fixture server: the pair is one slot in Your work with the decide's top line showing under the look; it opens
// as two steps (T46) on levain's dialog stack (T54): the look in front, the decide behind it in the pile, each with its
// own picks and notes; Next holds the verdict and sends the look away (frames mid-motion), Back brings it back; Escape
// and ✕ close the whole pair; a reopen after step 1 lands on step 2, and its close collapses into the card (frames); one
// Send posts one `answers` action carrying both; the pair leaves the stack. T78: the decide's step has the lone decide's
// own-words box; words with no option send as the decide's answer, with the look's verdict, in the same one action. Under Reduce Motion, the look's leaving is a
// cross-fade. Captures the pair closed, each step, and an unpaired decide (D13) closed and open, into <out>. On the PC (a browser),
// through pc.sh, after the page is built: node e2e/pair-check.mjs <out>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(process.argv[2] ?? 'pair-out');
// MODE=dark|light: the board's mode (?mode=), for the captures; unset, the board's own
const mode = process.env.MODE ?? '';
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pair-check-'));
const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const pair = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'pair.json'), 'utf8'));
// the pair first in Your work (the phone's pile shows its top card), no alarms ahead of it
const s = structuredClone(raw);
s.queue = { ...s.queue, decide: [...pair.decide, ...s.queue.decide], look: [...pair.look, ...s.queue.look] };
s.watch = { ...s.watch, runs: [] };
const stateFile = path.join(tmp, 'state.json');
fs.writeFileSync(stateFile, JSON.stringify(s));

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, got) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || got === undefined ? '' : ': ' + JSON.stringify(got)}`); };
const settled = async p => { await p.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))); await pause(150); };
const servers = [];
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { servers.forEach(x => x.kill()); process.exit(1); });
const serve = async () => {
  // port 0: the server takes a free one and prints it on its first line
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_STATE: stateFile }, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(srv);
  return new Promise((res, rej) => { srv.stdout.once('data', d => res(/localhost:(\d+)/.exec(String(d))?.[1] ?? rej(new Error('no port: ' + d)))); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [width, label, phone] of [[1440, 'desktop', false], [402, 'phone', true]]) {
    const port = await serve(), base = `http://localhost:${port}/`;
    const state = async () => (await fetch(base + 'api/state')).json();
    const p = await b.newPage({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 2 : 1, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const errors = []; p.on('pageerror', e => errors.push(e.message));
    const actions = []; p.on('request', r => { if (r.url().endsWith('/api/action') && r.method() === 'POST') { const a = JSON.parse(r.postData() ?? '{}'); if (a.kind !== 'viewed') actions.push(a); } });
    await p.goto(base + (mode ? '?mode=' + mode : ''), { waitUntil: 'networkidle' });
    await pause(1200); await settled(p);
    const section = p.locator('section[aria-label="Your work"]').first();
    const press = loc => (phone ? loc.tap() : loc.click());
    const slot = section.locator('[data-stack-card="L8"]');
    const clip = async () => section.evaluate(e => { const c = e.getBoundingClientRect(); return { x: c.x, y: c.y, width: c.width, height: c.height + 8 }; });

    // closed: one slot, the look on top, the decide's top line under it
    check(`${label}: the look and its decide are one slot`, (await slot.count()) === 1 && (await section.locator('[data-stack-card="D14"]').count()) === 0 && (await slot.locator('[data-pair="D14"]').count()) === 1);
    const geo = await slot.evaluate(el => {
      const top = el.querySelector('.pair > .card.compact').getBoundingClientRect(), under = el.querySelector('[data-pair-under]').getBoundingClientRect();
      const meta = el.querySelector('[data-pair-under] .meta').getBoundingClientRect();
      return { lookBottom: top.bottom, underTop: under.top, underBottom: under.bottom, metaTop: meta.top, metaBottom: meta.bottom, inset: [under.left - top.left, top.right - under.right] };
    });
    check(`${label}: the decide's card sits under the look, its top tucked behind, inset like a pile`, geo.underTop < geo.lookBottom && geo.underBottom > geo.lookBottom + 12 && geo.inset.every(x => x > 2), geo);
    check(`${label}: the decide's top line shows below the look, whole`, geo.metaTop >= geo.lookBottom - 0.5 && geo.metaBottom <= geo.underBottom, geo);
    check(`${label}: it reads Decide · D14 and its title`, /Decide · D14 · Settings header layout/.test(await slot.locator('[data-pair-under]').innerText()));
    if (phone) {
      // the pile's cards behind the pair still show their edges below it
      const edges = await section.locator('[role="list"]').first().evaluate(l => {
        const items = [...l.querySelectorAll(':scope > [role="listitem"]')].map(e => e.querySelector('[data-stack-card]').getBoundingClientRect().bottom);
        return { top: items[0], behind: items.slice(1, 4) };
      });
      check('phone: the cards behind the pair show their edges below it', edges.behind.length > 0 && edges.behind.every(b => b > edges.top + 4), edges);
    }
    await p.screenshot({ path: `${out}/pair-closed-${label}.png`, clip: await clip() });

    // the unpaired decide, closed, for the side by side (on the phone, step the pile to it)
    if (phone) {
      for (let i = 0; i < 6 && (await section.locator('[role="list"]').first().getAttribute('data-top')) !== 'D13'; i++) {
        const top = await section.locator('[role="list"]').first().getAttribute('data-top'), bb = await section.locator(`[data-stack-card="${top}"]`).boundingBox();
        const cdp = await p.context().newCDPSession(p), y = bb.y + bb.height / 2;
        const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
        await touch('touchStart', bb.x + bb.width / 2); for (let k = 1; k <= 8; k++) { await touch('touchMove', bb.x + bb.width / 2 - k * 28); await pause(16); } await touch('touchEnd', 0); await pause(900);
      }
    }
    await settled(p);
    await p.screenshot({ path: `${out}/single-closed-${label}.png`, clip: await clip() });
    await press(section.locator('[data-stack-card="D13"] [data-card-title]')); await pause(1100); await settled(p);
    await p.screenshot({ path: `${out}/single-open-${label}.png` });
    await p.keyboard.press('Escape'); await pause(900);
    if (phone) { await p.reload({ waitUntil: 'networkidle' }); await pause(1200); }

    // T46 on levain's stack (T54): the look in front, the decide behind it in the pile; Next sends the look away and
    // brings the decide forward; Back brings the look back; any close closes the whole pair
    const openPair = async () => { await press(section.locator('[data-stack-card="L8"] .pair > .card.compact [data-card-title]')); await pause(1100); await settled(p); };
    const dialog = p.getByRole('dialog');
    const look = dialog.getByRole('region', { name: 'Step 1 of 2: Look L8' }), decide = dialog.getByRole('region', { name: 'Step 2 of 2: Decide D14' });
    // inside the dialog the focus is in (the first [role=dialog] in the page needn't be the pair's)
    const focusIn = () => p.evaluate(() => { const a = document.activeElement; return { inside: !!a?.closest('[data-dialog-stack] [role="dialog"]'), name: a?.getAttribute('aria-label') ?? a?.tagName, dialogs: [...document.querySelectorAll('[role="dialog"]')].map(d => d.getAttribute('aria-label')) }; });
    // the stack's panels, front first: which step each holds, where it is, how it's drawn
    const panels = () => p.evaluate(() => [...document.querySelectorAll('[data-dialog-stack] [data-stack-depth]')].map(e => {
      // the panel; its surface (levain's cardId layer: what grows out of the card and collapses into it); its content
      const r = e.getBoundingClientRect(), cs = getComputedStyle(e), m = new DOMMatrixReadOnly(cs.transform === 'none' ? undefined : cs.transform);
      const sf = e.querySelector(':scope > [data-stack-surface]'), sr = (sf ?? e).getBoundingClientRect();
      return { depth: +e.getAttribute('data-stack-depth'), step: e.querySelector('section[aria-label]')?.getAttribute('aria-label')?.replace(/:.*/, ''), role: e.getAttribute('role'),
        inert: e.hasAttribute('inert'), top: r.top, bottom: r.bottom, width: r.width, height: r.height, ty: m.f, scale: m.a, opacity: +cs.opacity,
        words: +getComputedStyle(e.lastElementChild).opacity, holds: sf?.getAttribute('data-stack-surface') ?? null, sw: sr.width, sh: sr.height };
    }));
    // frames through a motion: a capture and the panels every ~60 ms
    const frames = async (name, n = 7) => { const got = []; for (let i = 0; i < n; i++) { got.push(await panels()); await p.screenshot({ path: `${out}/${name}-${label}-${i}.png` }); await pause(30); } return got; };

    // opening at the look: its surface grows out of the pair's card (levain's cardId)
    const cardBox = await section.locator('[data-stack-card="L8"]').boundingBox();
    await press(section.locator('[data-stack-card="L8"] .pair > .card.compact [data-card-title]'));
    let fs_ = await frames('pair-open');
    await pause(600); await settled(p);
    let ps = await panels();
    // T93: on the phone the pair is levain's pile of bottom sheets: the look's rises, docked to the bottom edge, and the
    // decide's peeks above it; no card morph there (t93-check shoots the rise)
    const vh = await p.evaluate(() => innerHeight);
    if (phone) check(`${label}: opening, the look is a bottom sheet docked to the bottom edge, inside the screen`, ps[0]?.step === 'Step 1 of 2' && Math.abs(ps[0].bottom - vh) <= 1 && ps[0].top >= 16, ps);
    else check(`${label}: opening, the look grows out of the pair's card`, ps[0]?.holds === 'card' && fs_.some(f => f[0] && f[0].step === 'Step 1 of 2' && f[0].sh < ps[0].sh - 8 && f[0].sh > cardBox.height - 8),
      { card: [cardBox.width, cardBox.height], open: ps[0] && [ps[0].sw, ps[0].sh, ps[0].holds], frames: fs_.map(f => f.map(x => [x.step, Math.round(x.sw), Math.round(x.sh)])) });
    check(`${label}: the pair opens as a stack of 2, the look in front (one dialog), step 1 of 2`, ps.length === 2 && ps[0].step === 'Step 1 of 2' && ps[0].role === 'dialog' && ps[1].step === 'Step 2 of 2' && (await dialog.count()) === 1 && (await look.count()) === 1 && /L8 · 1 of 2/.test(await dialog.innerText()), ps);
    check(`${label}: the decide sits behind, inert and word-less, its edge showing ${phone ? 'above' : 'below'} the look`, ps[1].inert && ps[1].role === null && ps[1].words === 0
      && (phone ? ps[1].top < ps[0].top - 4 : ps[1].bottom > ps[0].bottom + 4) && ps[1].width < ps[0].width, ps);
    // T242 (items.tsx:53-57): the screenshot is the look's one After thumbnail; the target opens from it in the viewer
    check(`${label}: the look's step shows its screenshot (the target opens from it), and one notes box of its own`, (await look.locator('img').count()) === 1 && (await dialog.locator('textarea').count()) === 1);
    check(`${label}: focus moves into the dialog`, (await focusIn()).inside, await focusIn());
    await p.screenshot({ path: `${out}/pair-pile-${label}.png` });
    const next = dialog.getByRole('button', { name: 'Next', exact: true });
    check(`${label}: Next is off with no verdict`, await next.isDisabled());
    await press(dialog.getByRole('group', { name: 'The look' }).getByRole('button', { name: 'Good' }));
    await dialog.locator('textarea').fill('the gap is off');
    check(`${label}: …and on once a verdict is picked, shown pressed`, (await next.isEnabled()) && (await dialog.locator('[aria-pressed="true"]').allInnerTexts()).join('|') === 'Good');
    await p.screenshot({ path: `${out}/pair-step1-${label}.png` });
    await press(next);
    fs_ = await frames('pair-next');
    check(`${label}: mid-motion, the look lifts and fades as it leaves`, fs_.some(f => f.some(x => x.step === 'Step 1 of 2' && x.ty < -1 && x.opacity > 0 && x.opacity < 1)), fs_.map(f => f.map(x => [x.step, Math.round(x.ty), x.opacity.toFixed(2)])));
    await settled(p);
    ps = await panels();
    check(`${label}: Next drops the look: the decide alone, in front, step 2 of 2`, ps.length === 1 && ps[0].step === 'Step 2 of 2' && ps[0].role === 'dialog' && (phone || ps[0].holds === 'card') && (await decide.count()) === 1 && (await look.count()) === 0 && /D14 · 2 of 2/.test(await dialog.innerText()), ps);
    check(`${label}: focus moves to the decide's dialog`, (await focusIn()).name === 'Settings header layout', await focusIn());
    check(`${label}: nothing is sent on Next`, actions.length === 0, actions);
    await p.screenshot({ path: `${out}/pair-decide-${label}.png` });
    await press(dialog.getByRole('button', { name: 'Back', exact: true }));
    fs_ = await frames('pair-back', 5); await settled(p);
    ps = await panels();
    check(`${label}: Back brings the look back to the front, the decide behind, its verdict and notes kept`, ps.length === 2 && ps[0].step === 'Step 1 of 2' && ps[1].inert && (await dialog.locator('[aria-pressed="true"]').allInnerTexts()).join('|') === 'Good' && (await dialog.locator('textarea').inputValue()) === 'the gap is off', ps);
    check(`${label}: focus moves to the look's dialog`, (await focusIn()).name === 'Settings header, both layouts', await focusIn());

    // Escape at the look closes the whole pair, both dialogs
    await p.keyboard.press('Escape'); await pause(900); await settled(p);
    check(`${label}: Escape at the look closes the whole pair`, (await dialog.count()) === 0 && (await panels()).length === 0);
    // ✕ at the look, too
    await openPair();
    await press(dialog.getByRole('button', { name: 'Close', exact: true })); await pause(900); await settled(p);
    check(`${label}: ✕ at the look closes the whole pair`, (await dialog.count()) === 0 && (await panels()).length === 0);

    // closed after step 1, it reopens at step 2 (the decide alone); its close collapses into the pair's card
    // the card's box while it shows (open, its dialog takes its layoutId and the card isn't drawn)
    const card = await section.locator('[data-stack-card="L8"]').boundingBox();
    await openPair();
    check(`${label}: reopened, it lands on step 2, the decide alone`, (await decide.count()) === 1 && (await panels()).length === 1);
    const open1 = (await panels())[0];
    await p.keyboard.press('Escape');
    fs_ = await frames('pair-close');
    // shrinking toward the card's box: narrower on desktop; on the phone (the card as wide as the dialog) shorter
    if (phone) check(`${label}: Escape closes it, the sheet dropping away`, fs_.some(f => f.length === 1 && f[0].top > open1.top + 8), { open: open1.top, frames: fs_.map(f => f.map(x => Math.round(x.top))) });
    else check(`${label}: Escape closes it, collapsing into the pair's card`, open1.holds === 'card' && fs_.some(f => f.length === 1 && (f[0].sw < open1.sw - 8 || f[0].sh < open1.sh - 8) && f[0].sw > card.width - 8 && f[0].sh > card.height - 8),
      { card: [card.width, card.height], open: [open1.sw, open1.sh, open1.holds], frames: fs_.map(f => f.map(x => [Math.round(x.sw), Math.round(x.sh)])) });
    await pause(400); await settled(p);
    check(`${label}: …and it's gone`, (await dialog.count()) === 0 && (await panels()).length === 0);
    await openPair();
    await press(dialog.getByRole('button', { name: 'Back', exact: true })); await pause(600); await settled(p);
    await press(next); await pause(600); await settled(p);

    // T78: the decide's step has the lone decide's own-words box (its Send first), then the step's Send
    const send = decide.getByRole('button', { name: 'Send', exact: true });
    const words = decide.getByRole('textbox', { name: 'Or answer in your own words' });
    check(`${label}: the decide's step has the lone decide's own-words box, empty, and no other`, (await decide.locator('textarea').count()) === 1 && (await words.count()) === 1 && (await words.inputValue()) === '');
    check(`${label}: …and one Send, the step's beside Back (the box's own is hidden)`, (await send.count()) === 1);
    check(`${label}: Send is off with no option and no words`, await send.isDisabled());
    await press(dialog.getByRole('group', { name: 'The decision' }).getByRole('button', { name: 'Stacked' })); await pause(200);
    check(`${label}: …and on once an option is picked`, await send.isEnabled());
    await words.fill('wider search box');
    await p.screenshot({ path: `${out}/pair-step2-${label}.png` });
    await press(send); await pause(1200);
    const answers = (await state()).answers;
    check(`${label}: one Send, one action carrying both`, actions.length === 1 && actions[0].kind === 'answers' && actions[0].answers.length === 2, actions);
    check(`${label}: each answer with its own notes`, answers.L8 === 'Good: the gap is off' && answers.D14 === 'Stacked: wider search box', answers);
    check(`${label}: the dialog closes and the pair leaves the stack`, (await dialog.count()) === 0 && (await section.locator('[data-stack-card="L8"]').count()) === 0);
    check(`${label}: the held verdict is cleared after Send`, await p.evaluate(() => !Object.keys(localStorage).some(k => /\.(L8(#verdict)?|D14)$/.test(k))));
    check(`${label}: no page errors`, errors.length === 0, errors);
    await p.close();

    // T78: own words and no option (a fresh server: the pair was answered above). The decide's answer is the words, the
    // look's verdict and notes go with it in the one batch, from the step's Send (the only one).
    {
      const port3 = await serve(), base3 = `http://localhost:${port3}/`;
      const w = await b.newPage({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 2 : 1, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const werr = []; w.on('pageerror', e => werr.push(e.message));
      const wacts = []; w.on('request', r => { if (r.url().endsWith('/api/action') && r.method() === 'POST') { const a = JSON.parse(r.postData() ?? '{}'); if (a.kind !== 'viewed') wacts.push(a); } });
      await w.goto(base3 + (mode ? '?mode=' + mode : ''), { waitUntil: 'networkidle' }); await pause(1200); await settled(w);
      const sec = w.locator('section[aria-label="Your work"]').first(), tapw = loc => (phone ? loc.tap() : loc.click());
      await tapw(sec.locator('[data-stack-card="L8"] .pair > .card.compact [data-card-title]')); await pause(1100); await settled(w);
      const wd = w.getByRole('dialog');
      await tapw(wd.getByRole('group', { name: 'The look' }).getByRole('button', { name: 'Good' }));
      await wd.locator('textarea').fill('the gap is off');
      await tapw(wd.getByRole('button', { name: 'Next', exact: true })); await pause(900); await settled(w);
      const step2 = wd.getByRole('region', { name: 'Step 2 of 2: Decide D14' });
      const sends = step2.getByRole('button', { name: 'Send', exact: true });
      check(`${label}, own words: one Send, off before any words`, (await sends.count()) === 1 && (await sends.isDisabled()));
      await step2.getByRole('textbox', { name: 'Or answer in your own words' }).fill('neither: keep the header as it is');
      check(`${label}, own words: words alone, no option, turn Send on`, (await step2.locator('[aria-pressed="true"]').count()) === 0 && (await sends.isEnabled()));
      await w.screenshot({ path: `${out}/pair-words-${label}.png` });
      await tapw(sends); await pause(1200);
      const wans = (await (await fetch(base3 + 'api/state')).json()).answers;
      check(`${label}, own words: one Send, one action carrying both`, wacts.length === 1 && wacts[0].kind === 'answers' && wacts[0].answers.length === 2, wacts);
      check(`${label}, own words: the decide's answer is the words, the look's verdict with its notes`, wans.L8 === 'Good: the gap is off' && wans.D14 === 'neither: keep the header as it is', wans);
      check(`${label}, own words: the dialog closes and the pair leaves the stack`, (await wd.count()) === 0 && (await sec.locator('[data-stack-card="L8"]').count()) === 0);
      check(`${label}, own words: no page errors`, werr.length === 0, werr);
      await w.close();
    }

    // Reduce Motion: the same steps are cross-fades, nothing moves (a fresh server: the pair was answered above)
    {
      const port2 = await serve(), base2 = `http://localhost:${port2}/`;
      const q = await b.newPage({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 2 : 1, reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      await q.goto(base2 + (mode ? '?mode=' + mode : ''), { waitUntil: 'networkidle' }); await pause(1200); await settled(q);
      const sec = q.locator('section[aria-label="Your work"]').first();
      const tapq = loc => (phone ? loc.tap() : loc.click());
      await tapq(sec.locator('[data-stack-card="L8"] .pair > .card.compact [data-card-title]')); await pause(1100); await settled(q);
      const qpanels = () => q.evaluate(() => [...document.querySelectorAll('[data-dialog-stack] [data-stack-depth]')].map(e => {
        const cs = getComputedStyle(e), m = new DOMMatrixReadOnly(cs.transform === 'none' ? undefined : cs.transform);
        return { step: e.querySelector('section[aria-label]')?.getAttribute('aria-label')?.replace(/:.*/, ''), ty: m.f, opacity: +cs.opacity };
      }));
      await tapq(q.getByRole('dialog').getByRole('group', { name: 'The look' }).getByRole('button', { name: 'Good' }));
      await tapq(q.getByRole('dialog').getByRole('button', { name: 'Next', exact: true }));
      const got = [];
      for (let i = 0; i < 7; i++) { await q.screenshot({ path: `${out}/reduce-next-${label}-${i}.png` }); got.push(await qpanels()); await pause(30); }
      const leaving = got.flat().filter(x => x.step === 'Step 1 of 2');
      check(`${label}, Reduce Motion: the look leaves as a cross-fade, without lifting`, leaving.some(x => x.opacity > 0 && x.opacity < 1) && leaving.every(x => Math.abs(x.ty) < 0.5), got.map(f => f.map(x => [x.step, Math.round(x.ty), x.opacity.toFixed(2)])));
      await q.close();
    }
  }
} finally {
  await b.close();
  servers.forEach(x => x.kill());
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(results.length && results.every(Boolean) ? 0 : 1);
