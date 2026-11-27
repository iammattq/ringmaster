#!/usr/bin/env node
// T156: Rerun on the Main is red card. The red card (core/suite.mjs redItem: auto "suite", no Not now) on two fixture
// servers, at 402 and 1440, dark and light: one with no merge held, one with a held merge listed ("Held: T153 (L-T153)").
// On each: the card is an Alarm in Your work; its dialog has Rerun, enabled. Pressing Rerun (the preview's mirror,
// board/src/apply.mjs) turns it to "Rerunning…", disabled, and the card's line to "Rerunning the suite…". Captures the card
// and the dialog idle and rerunning, and the held card, into <out>.
// On the PC, through t156-pc.sh, after the page is built: node e2e/t156-capture.mjs <out>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(process.argv[2] ?? 't156-out');
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't156-'));
const TITLE = 'Main is red: the suite after fix/t155-start-slack failed (run s-mhq2a)';
const base = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
/** The red card as redItem builds it, `held` merges listed. */
const redCard = (held) => ({ id: 'W-main-red', title: TITLE,
  what: `The whole suite failed on main at 57f985b9c1 (main suite after fix/t155-start-slack; its output in <state>/main-suite-s-mhq2a.log). Every merge is held until main is green: the fix merges with ringmaster merge <branch> … --fix-red, and the suite after it clears this when it passes. If the failure is flaky, rerun it.${held.length ? ` Held: ${held.join(', ')}.` : ''}`,
  commands: ['ringmaster suite run'], auto: 'suite', dismiss: false, ...(held.length ? { held } : {}) });
const stateFor = (name, held) => {
  const s = structuredClone(base);
  s.watch = { ...s.watch, runs: [redCard(held), ...(s.watch?.runs ?? [])] };
  const f = path.join(tmp, `${name}.json`);
  fs.writeFileSync(f, JSON.stringify(s));
  return f;
};

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, got) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || got === undefined ? '' : ': ' + JSON.stringify(got)}`); };
const settled = async p => { await p.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))); await pause(150); };
const servers = [];
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { servers.forEach(x => x.kill()); process.exit(1); });
const serve = (stateFile) => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_STATE: stateFile }, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(srv);
  return new Promise((res, rej) => { srv.stdout.once('data', d => res(/localhost:(\d+)/.exec(String(d))?.[1] ?? rej(new Error('no port: ' + d)))); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const SHAPES = [
  ['402', { viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }],
  ['1440', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }],
];
const id = 'alarm-W-main-red';
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  const heldUrl = `http://localhost:${await serve(stateFor('held', ['T153 (L-T153)']))}/`;
  for (const [label, opts] of SHAPES) for (const mode of ['dark', 'light']) {
    // a fresh red card each time: Rerun pressed on one shape leaves the fixture server's card rerunning
    const plain = `http://localhost:${await serve(stateFor(`plain-${label}-${mode}`, []))}/`;
    const tag = `${label}-${mode}`, phone = !!opts.hasTouch;
    const open = async (p, card) => {
      const t = await card.locator('[data-card-title]').boundingBox();
      await (phone ? p.touchscreen.tap(t.x + t.width / 2, t.y + t.height / 2) : p.mouse.click(t.x + t.width / 2, t.y + t.height / 2)); await pause(1100); await settled(p);
      return p.getByRole('dialog');
    };
    const close = async (p) => { await p.keyboard.press('Escape'); await pause(900); await settled(p); };
    for (const [kind, url] of [['idle', plain], ['held', heldUrl]]) {
      const ctx = await b.newContext(opts), p = await ctx.newPage();
      const errors = []; p.on('pageerror', e => errors.push(e.message));
      await p.goto(`${url}?mode=${mode}`, { waitUntil: 'networkidle' });
      await pause(1200); await settled(p);
      const section = p.locator('section[aria-label="Your work"]').first();
      const card = section.locator(`[data-stack-card="${id}"]`).first();
      const face = await card.evaluate(el => ({ text: el.innerText, glyph: el.querySelector('svg.st')?.dataset.status ?? '' }));
      check(`${tag} ${kind}: an Alarm card titled "${TITLE}", red glyph`, /Alarm/.test(face.text) && face.text.includes(TITLE) && face.glyph === 'blocked', face);
      if (kind === 'held') check(`${tag} held: the card's line names the held merge`, (await card.locator('p.line').innerText()).trim() === 'Held for green: T153 (L-T153)', face.text);
      await p.screenshot({ path: `${out}/t156-board-${kind}-${tag}.png` });
      await card.screenshot({ path: `${out}/t156-card-${kind}-${tag}.png` });
      const dlg = await open(p, card);
      const rerun = dlg.getByRole('button', { name: 'Rerun', exact: true });
      check(`${tag} ${kind}: the dialog has Rerun, enabled, and no Not now`, (await rerun.count()) === 1 && await rerun.isEnabled() && (await dlg.getByRole('button', { name: 'Not now' }).count()) === 0, await dlg.innerText());
      if (kind === 'held') check(`${tag} held: the dialog names the held merge`, (await dlg.innerText()).includes('Held: T153 (L-T153).'), await dlg.innerText());
      // the log path wraps inside the sheet (T156 review): nothing in the dialog's body runs past its edge
      const spill = await dlg.evaluate(d => [...d.querySelectorAll('p')].filter(el => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > d.getBoundingClientRect().right + 1).map(el => el.textContent.slice(0, 60)));
      check(`${tag} ${kind}: no line in the dialog runs past its edge`, spill.length === 0, spill);
      await p.screenshot({ path: `${out}/t156-open-${kind}-${tag}.png` });
      if (kind === 'idle') {
        await rerun.click(); await pause(600); await settled(p);
        const going = dlg.getByRole('button', { name: 'Rerunning…' });
        check(`${tag}: Rerun pressed turns to Rerunning…, disabled`, (await going.count()) === 1 && await going.isDisabled(), await dlg.innerText());
        await p.screenshot({ path: `${out}/t156-open-rerunning-${tag}.png` });
        await close(p);
        check(`${tag}: the card says Rerunning the suite…`, (await card.locator('[data-rerunning]').count()) === 1 && (await card.innerText()).includes('Rerunning the suite…'), await card.innerText());
        await card.screenshot({ path: `${out}/t156-card-rerunning-${tag}.png` });
        await p.screenshot({ path: `${out}/t156-board-rerunning-${tag}.png` });
      }
      check(`${tag} ${kind}: no page errors`, errors.length === 0, errors);
      await ctx.close();
    }
  }
} finally { servers.forEach(x => x.kill()); await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
process.exit(results.every(Boolean) ? 0 : 1);
