#!/usr/bin/env node
// T259 round 4 (D-T259menu, D-T259cover): New task, New idea and New question are one cream button at the board's
// bottom-right, levain's FabMenu (AddMenu.tsx), that slides to each form; open, the panel keeps the button's fill
// (levain v0.14.0's openFill, its contents in light mode's colours), every text in it checked for contrast. The same script makes the before (main's page:
// the board closed, its New buttons in Ideas) and the after, against the fixture server (fixture-server.mjs: the
// actions and the image upload are applied in memory, so what's sent really lands):
//   node e2e/t259-capture.mjs <out> <dist> [before|after]
// At 1440 x 900 (desktop, a mouse) and 402 x 874 (an iPhone's user agent, taps), dark and light:
//   closed-<desktop|phone>-<theme>-<before|after>.png   the board at rest                              both phases
//   list-…-after.png                                     the open list, in the button's fill            after
//   form-<task|idea|question>-…-<before|after>.png       each form typed into (the task with an image); both phases
//                                                        before, main's dialog from its New button in Ideas
// The form and list shots are like for like (round 4 review): each on a fresh fixture server and page (nothing sent
// before it), at the board's top, the phone on Ideas, no pointer marker; each logs its scroll and columns to compare.
//   flow-<desktop|phone>-<theme>.webm                    the whole flow at real pace, with a pointer marker after
//   flow-sheet-<desktop|phone>-<theme>.png               its key moments, labelled                      after
// The flow: the board at rest; the column under the button scrolled to its end (clear of it); the button opens on its
// list; New task: typed, an image added, Queue: it closes into the button and the task is in Queued; reopened, it's on
// its list (levain v0.14.0); New idea: typed, Add: it's in Ideas; New question: typed, Ask: it's in Questions (a still of
// each form); New task again: typed, Escape (back to the list),
// Escape (closed); opened again: New task, the draft still there.
// Checks as PASS/FAIL lines (`before` logs NOTE lines); exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t259-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l); };

// one fixture server per run, so each starts from the fixture's own state
const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg) }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const FAB = '[data-fab-menu]', TRIGGER = '[data-fab-trigger]';
const IMAGE = fs.readFileSync(path.join(here, 'fixture', 'screenshot.jpg'));
const FORMS = {
  task: { field: '#add-task-text', verb: 'Queue', text: 'Show the release notes under each version', column: 'Queued' },
  idea: { field: '#add-todo-text', verb: 'Add', text: 'A weekly digest of what shipped', column: 'Ideas' },
  question: { field: '#add-question-text', verb: 'Ask', text: 'Can a task wait on another one?', column: 'Ideas' },
};
const DRAFT = 'Let the PM pin a card to the top of Queued';
const FILLS = { dark: 'rgb(245, 233, 207)', light: 'rgb(220, 229, 246)' };
const MARKS = { dark: 'rgb(43, 36, 24)', light: 'rgb(0, 0, 0)' };

// the pointer marker: a dot that follows the mouse, a ring on each press (a tap has no hover: the dot shows only then)
const MARKER = () => {
  const css = `#t259-dot,#t259-ring{position:fixed;left:0;top:0;pointer-events:none;z-index:2147483647;border-radius:50%;transform:translate(-50%,-50%)}
#t259-dot{width:18px;height:18px;background:rgba(255,64,64,.85);box-shadow:0 0 0 2px #fff;opacity:0;transition:opacity .2s}
#t259-ring{width:22px;height:22px;border:3px solid rgba(255,64,64,.9);opacity:0}
#t259-ring.on{animation:t259ring .5s ease-out}
@keyframes t259ring{from{opacity:1;width:22px;height:22px}to{opacity:0;width:64px;height:64px}}`;
  const add = () => {
    if (document.getElementById('t259-dot')) return;
    const s = document.createElement('style'); s.textContent = css; document.head.append(s);
    const dot = document.createElement('div'); dot.id = 't259-dot';
    const ring = document.createElement('div'); ring.id = 't259-ring';
    document.body.append(dot, ring);
    const at = (el, e) => { el.style.left = e.clientX + 'px'; el.style.top = e.clientY + 'px'; };
    addEventListener('pointermove', e => { at(dot, e); if (e.pointerType === 'mouse') dot.style.opacity = '1'; }, true);
    addEventListener('pointerdown', e => {
      at(dot, e); at(ring, e); dot.style.opacity = '1';
      ring.classList.remove('on'); void ring.offsetWidth; ring.classList.add('on');
      if (e.pointerType !== 'mouse') setTimeout(() => { dot.style.opacity = '0'; }, 500);
    }, true);
  };
  if (document.body) add(); else addEventListener('DOMContentLoaded', add);
};

/** Presses `target` as a person would: the mouse travels to it on desktop; a tap on the phone. */
const press = async (p, phone, target) => {
  const l = typeof target === 'string' ? p.locator(target).first() : target;
  if (phone) { await l.tap(); return; }
  const r = await l.boundingBox();
  await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2, { steps: 24 }); await pause(150);
  await l.click();
};
/** Scrolls whatever scrolls under (x, y) to its end, a step at a time, at a reading pace. */
const scrollUnder = async (p, phone, x, y) => {
  if (!phone) await p.mouse.move(x, y, { steps: 20 });
  for (let i = 0; i < 60; i++) {
    const moved = await p.evaluate(([x, y]) => {
      let el = document.elementFromPoint(x, y);
      while (el && el !== document.documentElement && !(el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
      const s = el && el !== document.documentElement ? el : document.scrollingElement;
      const before = s.scrollTop; s.scrollBy({ top: 90, behavior: 'smooth' });
      return new Promise(r => setTimeout(() => r(s.scrollTop !== before), 140));
    }, [x, y]);
    if (!moved) break;
  }
};
/** What the closed button sits over (anything a press could reach), outside the menu. */
const under = p => p.evaluate(sel => {
  const f = document.querySelector(sel)?.getBoundingClientRect();
  if (!f) return [];
  return [...document.querySelectorAll('button, a, input, textarea, [role="button"], .card')].filter(x => !x.closest(sel)).map(x => ({ x, r: x.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0 && r.height > 0 && r.left < f.right && r.right > f.left && r.top < f.bottom && r.bottom > f.top)
    .map(({ x }) => (x.getAttribute('aria-label') || x.textContent || x.tagName).trim().replace(/\s+/g, ' ').slice(0, 40));
}, FAB);
/** The phone shows one column at a time: its pill brings it in. */
const column = async (p, phone, name) => { if (phone) { const pill = p.locator(`[data-pill="${name}"]`).first(); if (await pill.count()) { await press(p, phone, pill); await pause(900); } } };
const level = p => p.locator(FAB).getAttribute('data-level');
/** The open panel's fill, and each text on screen in it (the list or the form in view) against what's behind it: the
 *  panel's fill, or a field's own background. Text under 4.5:1 is listed (3:1 for 18.66px bold or 24px and up). */
const contrast = p => p.evaluate(sel => {
  const rgb = c => { const m = /rgba?\(([^)]+)\)/.exec(c) ?? /color\(srgb ([^)]+)\)/.exec(c); if (!m) return null; const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); const k = c.startsWith('color(') ? 255 : 1; return { r: v[0] * k, g: v[1] * k, b: v[2] * k, a: v[3] ?? 1 }; };
  const lum = ({ r, g, b }) => { const f = x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (x, y) => { const [h, l] = [lum(x), lum(y)].sort((a, b) => b - a); return (h + 0.05) / (l + 0.05); };
  const menu = document.querySelector(sel), fill = getComputedStyle(menu).backgroundColor;
  const behind = el => { for (let e = el; e && e !== menu.parentElement; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c && c.a > 0.5) return c; } return rgb(fill); };
  const live = e => !e.closest('[inert]') && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && Number(getComputedStyle(e).opacity) > 0;
  const seen = [], low = [], odd = [];
  for (const e of menu.querySelectorAll('*')) {
    if (!live(e)) continue;
    const field = e.tagName === 'TEXTAREA' || e.tagName === 'INPUT';
    if (!([...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) || (field && (e.value || e.placeholder)))) continue;
    const cs = getComputedStyle(e), fg = rgb(cs.color), bg = behind(e);
    const words = (field ? e.value || e.placeholder : e.textContent).trim().replace(/\s+/g, ' ').slice(0, 30);
    if (!fg || !bg) { odd.push(`${words}: ${cs.color}`); continue; }
    const big = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && Number(cs.fontWeight) >= 700);
    const r = ratio(fg, bg); seen.push(r);
    if (r < (big ? 3 : 4.5)) low.push(`"${words}" ${r.toFixed(2)}:1`);
    // a placeholder is text too: its colour is the ::placeholder's
    if (field && !e.value && e.placeholder) {
      const ph = rgb(getComputedStyle(e, '::placeholder').color);
      if (ph) { const q = ratio(ph, bg); seen.push(q); if (q < 4.5) low.push(`placeholder "${words}" ${q.toFixed(2)}:1`); }
    }
  }
  return { fill, n: seen.length, min: seen.length ? Math.min(...seen) : 0, low, odd };
}, FAB);
const aa = c => `${c.n} texts, the lowest ${c.min.toFixed(2)}:1${c.low.length ? '; under: ' + c.low.join(', ') : ''}${c.odd.length ? '; unread: ' + c.odd.join(', ') : ''}`;
const isOpen = async p => (await p.locator(FAB).getAttribute('data-open')) === 'true';

const b = await chromium.launch({ executablePath: exe, headless: true });

/** One like-for-like shot (round 4 review): its own fixture server and page, so the data is the fixture's own (nothing
 *  sent before it); no pointer marker, no recording; the board at its top, the phone on Ideas (where main's New buttons
 *  are). Then `act` opens what's shot: main's dialog (before) or the menu (after). */
const fresh = async (w, h, theme, act) => {
  const phone = w < 600;
  const { srv, base } = await serve();
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}) });
  const p = await ctx.newPage();
  try {
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
    await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await p.evaluate(() => document.fonts.ready); await pause(1500);
    await column(p, phone, 'Ideas');
    if (!phone) await p.mouse.move(w * 0.45, h * 0.5);
    await act(p, phone);
  } finally { await ctx.close(); srv.kill(); }
};
/** Types `form` into its field (the task with an image) in `scope`: main's dialog or the menu's form. */
const fill = async (p, phone, scope, form, id) => {
  await scope.locator(form.field).click(); await p.keyboard.type(form.text); await pause(300);
  if (id === 'task') {
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), press(p, phone, scope.locator('button', { hasText: /Add image/ }).first())]);
    await chooser.setFiles({ name: 'screenshot.jpg', mimeType: 'image/jpeg', buffer: IMAGE }); await pause(1400);
  }
};
/** The scroll and the data a shot was taken on, so a pair's two can be compared: logged with each. */
const scene = p => p.evaluate(() => {
  const scrolled = [...document.querySelectorAll('*')].filter(e => e.scrollTop > 0).length + (document.scrollingElement.scrollTop > 0 ? 1 : 0);
  const pills = [...document.querySelectorAll('[data-pill]')].map(e => e.textContent.trim().replace(/\s+/g, ' ')).join(' | ');
  const counts = [...document.querySelectorAll('[data-column] > header, section[aria-label] > header')].map(e => e.textContent.trim().replace(/\s+/g, ' ')).filter(Boolean).slice(0, 6).join(' | ');
  return `scrolled: ${scrolled ? 'yes' : 'no'}; ${pills || counts}`;
});

for (const [w, h] of [[1440, 900], [402, 874]]) for (const theme of ['dark', 'light']) {
  const tag = `${w < 600 ? 'phone' : 'desktop'} ${theme}`, at = f => `${out}/${f}-${w < 600 ? 'phone' : 'desktop'}-${theme}`;
  for (const [id, form] of Object.entries(FORMS)) {
    try {
      await fresh(w, h, theme, async (p, phone) => {
        let scope;
        if (after) {
          await press(p, phone, TRIGGER); await pause(900);
          await press(p, phone, `[data-fab-item="${id}"]`); await pause(900);
          scope = p.locator(`[data-fab-level="${id}"]`);
        } else {
          await press(p, phone, `[data-new="${id}"]`); await pause(1200);
          scope = p.getByRole('dialog').last();
        }
        await fill(p, phone, scope, form, id);
        // the board back at its top: reaching main's New question on the phone scrolls it (the button is below the fold)
        await p.evaluate(() => { document.scrollingElement.scrollTo(0, 0); for (const e of document.querySelectorAll('*')) if (e.scrollTop > 0) e.scrollTop = 0; });
        await pause(500);
        await p.screenshot({ path: `${at(`form-${id}`)}-${phaseArg}.png` });
        must(true, `${tag}: ${after ? `the menu's New ${id} form` : `main's New ${id} dialog`}, typed, on the fixture's own data (form-${id}-${phaseArg}; ${await scene(p)})`);
      });
    } catch (e) { must(false, `${tag}: form-${id}-${phaseArg}: ${e.message.split('\n')[0]}`); }
  }
  if (after) {
    try {
      await fresh(w, h, theme, async (p, phone) => {
        await press(p, phone, TRIGGER); await pause(1200); // the tap's marker isn't drawn here: the close control shows
        await p.screenshot({ path: `${at('list')}-after.png` });
        must(await isOpen(p), `${tag}: list-after, the open list, no marker over the close control (${await scene(p)})`);
      });
    } catch (e) { must(false, `${tag}: list-after: ${e.message.split('\n')[0]}`); }
  }
}

for (const [w, h] of [[1440, 900], [402, 874]]) for (const theme of ['dark', 'light']) {
  const phone = w < 600, name = phone ? 'phone' : 'desktop', tag = `${name} ${theme}`, at = f => `${out}/${f}-${name}-${theme}`;
  const { srv, base } = await serve();
  const vdir = fs.mkdtempSync(path.join(out, '.video-'));
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, ...(after ? { recordVideo: { dir: vdir, size: { width: w, height: h } } } : {}), ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}) });
  if (after) await ctx.addInitScript(MARKER);
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', e => errors.push(e.message));
  const stills = [];
  const still = async label => stills.push({ label, png: (await p.screenshot()).toString('base64') });
  try {
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
    await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await p.evaluate(() => document.fonts.ready); await pause(1500);
    const news = await p.evaluate(() => [...document.querySelectorAll('[aria-label="Ideas"][data-column] [data-new]')].map(x => x.getAttribute('data-new')));
    must(news.length === 0, `${tag}: no New buttons in the Ideas column${news.length ? ' (' + news.join(', ') + ')' : ''}`);
    await p.screenshot({ path: `${at('closed')}-${phaseArg}.png` });
    if (!after) { await ctx.close(); srv.kill(); fs.rmSync(vdir, { recursive: true, force: true }); continue; }

    // 1. at rest: the closed button, the designer's fill and mark
    if (!phone) await p.mouse.move(w * 0.45, h * 0.5);
    const look = await p.evaluate(sel => { const e = document.querySelector(sel), t = e.querySelector('[data-fab-trigger]'); const r = e.getBoundingClientRect(); return { bg: getComputedStyle(e).backgroundColor, mark: getComputedStyle(t).color, w: r.width, right: Math.round(innerWidth - r.right), bottom: Math.round(innerHeight - r.bottom) }; }, FAB);
    must(look.bg === FILLS[theme] && look.mark === MARKS[theme], `${tag}: closed, the designer's fill ${look.bg} and mark ${look.mark}`);
    must(look.w === 56 && look.right >= 24 && look.bottom >= 24, `${tag}: a 56px circle, ${look.right}px and ${look.bottom}px from the corner`);
    const atRest = await under(p);
    console.log(`${tag}: at rest the button is over: ${atRest.length ? atRest.join('; ') : 'nothing'} (D-T259cover)`);
    await pause(900); await still('At rest');

    // 2. the column under the button, scrolled to its end
    const f = await p.locator(FAB).boundingBox();
    await scrollUnder(p, phone, f.x - 40, f.y + f.height / 2); await pause(900);
    const atEnd = await under(p);
    must(atEnd.length === 0, `${tag}: scrolled to the end, nothing under the button${atEnd.length ? ' (' + atEnd.join('; ') + ')' : ''}`);
    await still('Scrolled to the end: clear of it');

    // 3. the list
    await press(p, phone, TRIGGER); await pause(900);
    const rows = await p.locator('[data-fab-item]').allTextContents();
    must(await isOpen(p) && JSON.stringify(rows) === '["New task","New idea","New question"]', `${tag}: opens on its list: ${rows.join(', ')}`);
    const open = await contrast(p);
    must(open.fill === FILLS[theme], `${tag}: open, the panel keeps the button's fill (${open.fill})`);
    must(open.n >= 3 && !open.low.length && !open.odd.length, `${tag}: the list's text on it is AA: ${aa(open)}`);
    await still('Open: the list, in the button\'s fill');

    // 4. each form: typed (the task with an image), sent; it closes into the button and the item lands
    for (const [id, form] of Object.entries(FORMS)) {
      if (!(await isOpen(p))) {
        await press(p, phone, TRIGGER); await pause(800);
        must(await level(p) === 'list', `${tag}: reopened after a send, it's on its list (levain v0.14.0)`);
      }
      await press(p, phone, `[data-fab-item="${id}"]`); await pause(700);
      must(await level(p) === id, `${tag}: New ${id} slides to its form`);
      await p.locator(form.field).click(); await p.keyboard.type(form.text, { delay: 50 }); await pause(400);
      if (id === 'task') {
        const add = p.locator(`[data-fab-level="task"] button`, { hasText: /Add image/ }).first();
        const [chooser] = await Promise.all([p.waitForEvent('filechooser'), press(p, phone, add)]);
        await chooser.setFiles({ name: 'screenshot.jpg', mimeType: 'image/jpeg', buffer: IMAGE }); await pause(1400);
        must(await p.locator('[data-fab-level="task"] img').count() > 0, `${tag}: the image shows in the task's form`);
        await still('New task: typed, an image added');
      } else await still(`New ${id}: typed`);
      const c = await contrast(p);
      must(c.fill === FILLS[theme] && c.n >= 3 && !c.low.length && !c.odd.length, `${tag}: New ${id}'s form, its text on the fill (${c.fill}) is AA: ${aa(c)}`);
      await press(p, phone, p.locator(`[data-fab-level="${id}"] button`, { hasText: new RegExp(`^${form.verb}$`) }).first());
      await pause(900);
      must(!(await isOpen(p)), `${tag}: ${form.verb} closes it back into the button`);
      await column(p, phone, form.column);
      const card = p.getByText(form.text).first();
      must(await card.count() > 0, `${tag}: the new ${id} is on the board (${form.column})`);
      if (await card.count()) {
        await card.evaluate(el => el.scrollIntoView({ behavior: 'smooth', block: 'center' })); await pause(1100);
        if (!phone) { const r = await card.boundingBox(); if (r) await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2, { steps: 20 }); }
        await pause(700);
      }
      if (id === 'task') await still('Queued: closed into the button, the task landed');
    }

    // 5. a draft: typed, Escape (back to the list), Escape (closed); opened again, it's there
    await press(p, phone, TRIGGER); await pause(800);
    await press(p, phone, '[data-fab-item="task"]'); await pause(700);
    await p.locator(FORMS.task.field).click(); await p.keyboard.type(DRAFT, { delay: 50 }); await pause(500);
    await p.keyboard.press('Escape'); await pause(700);
    must(await level(p) === 'list' && await isOpen(p), `${tag}: Escape steps back to the list`);
    await p.keyboard.press('Escape'); await pause(900);
    must(!(await isOpen(p)), `${tag}: Escape again closes it`);
    await press(p, phone, TRIGGER); await pause(800);
    must(await level(p) === 'list', `${tag}: opened again, it's on its list`);
    await press(p, phone, '[data-fab-item="task"]'); await pause(900);
    must(await p.locator(FORMS.task.field).inputValue() === DRAFT, `${tag}: opened again, the draft is still there`);
    await still('Opened again: the draft kept');
    await pause(700); await p.keyboard.press('Escape'); await pause(400); await p.keyboard.press('Escape'); await pause(1000);
    must(errors.length === 0, `${tag}: no page errors${errors.length ? ': ' + errors.join('; ') : ''}`);
  } catch (e) {
    must(false, `${tag}: the flow stopped: ${e.message.split('\n')[0]}`);
  }
  const video = p.video();
  await ctx.close();
  if (video) fs.renameSync(await video.path(), `${at('flow')}.webm`);
  fs.rmSync(vdir, { recursive: true, force: true });
  srv.kill();
  if (!after) continue;

  // the sheet: the stills in a grid, each labelled with its step
  const cols = phone ? Math.min(stills.length, 5) : 3, cw = phone ? 260 : 560;
  const sheet = await b.newPage({ viewport: { width: cols * (cw + 16) + 16, height: 400 }, deviceScaleFactor: 1 });
  await sheet.setContent(`<body style="margin:0;padding:16px;background:#1b1a18;font:600 15px system-ui;color:#eee;display:grid;grid-template-columns:repeat(${cols},${cw}px);gap:16px">${stills.map((s, i) => `<figure style="margin:0"><figcaption style="margin-bottom:8px">${i + 1}. ${s.label}</figcaption><img style="width:${cw}px;display:block;border-radius:6px" src="data:image/png;base64,${s.png}"></figure>`).join('')}</body>`);
  await sheet.waitForLoadState('load');
  await sheet.screenshot({ path: `${at('flow-sheet')}.png`, fullPage: true });
  await sheet.close();
  console.log(`${tag}: flow-${name}-${theme}.webm, flow-sheet-${name}-${theme}.png (${stills.length} stills)`);
}
await b.close();
process.exit(fails ? 1 : 0);
