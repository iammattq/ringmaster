#!/usr/bin/env node
// T152: the PM logged out. The doorbell heard a PM turn end with "Login reached its time limit · Please run /login"
// (doorbell/hooks/login.ts) and wrote pm-login.json; the board shows its run item as an alarm in Your work. On a fixture
// server with that alarm first (the same fields loginRun builds, the exact text from 2026-11-24), at 402 and 1440: checks
// the card is first, an Alarm titled "PM logged out: run /login in its terminal", and that its dialog names /login and has
// no Not now (it clears itself on the PM's next normal turn); captures the card and the dialog into <out>.
// On the PC, through t152-pc.sh, after the page is built: node e2e/t152-capture.mjs <out>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(process.argv[2] ?? 't152-out');
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't152-'));
const ANSWER = 'Login reached its time limit · Please run /login';
const TITLE = 'PM logged out: run /login in its terminal';
const s = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
s.watch = { ...s.watch, runs: [{ id: 'W-pm-login', title: TITLE,
  what: `The PM's last turn ended with "${ANSWER}": until you run /login in the PM's terminal, every prompt (the doorbell's too) gets the same reply and nothing moves. This clears itself on the PM's next normal turn.`,
  commands: ['/login'], dismiss: false, auto: 'doorbell', at: s.recordedAt }, ...(s.watch?.runs ?? [])] };
const stateFile = path.join(tmp, 'state.json');
fs.writeFileSync(stateFile, JSON.stringify(s));

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, got) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || got === undefined ? '' : ': ' + JSON.stringify(got)}`); };
const settled = async p => { await p.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))); await pause(150); };
const servers = [];
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { servers.forEach(x => x.kill()); process.exit(1); });
const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_STATE: stateFile }, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(srv);
  return new Promise((res, rej) => { srv.stdout.once('data', d => res(/localhost:(\d+)/.exec(String(d))?.[1] ?? rej(new Error('no port: ' + d)))); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const SHAPES = [
  ['402', { viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }],
  ['1440', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }],
];
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  const base = `http://localhost:${await serve()}/`;
  for (const [label, opts] of SHAPES) for (const mode of ['dark', 'light']) {
    const tag = `${label}-${mode}`, phone = !!opts.hasTouch;
    const ctx = await b.newContext(opts), p = await ctx.newPage();
    const errors = []; p.on('pageerror', e => errors.push(e.message));
    await p.goto(`${base}?mode=${mode}`, { waitUntil: 'networkidle' });
    await pause(1200); await settled(p);
    const section = p.locator('section[aria-label="Your work"]').first();
    const id = 'alarm-W-pm-login', card = section.locator(`[data-stack-card="${id}"]`).first();
    const first = phone ? await section.locator('[role="list"]').first().getAttribute('data-top') : await section.locator('[data-stack-card]').first().getAttribute('data-stack-card');
    check(`${tag}: the login alarm is first in Your work`, first === id, first);
    const face = await card.evaluate(el => ({ text: el.innerText, glyph: el.querySelector('svg.st')?.dataset.status ?? '' }));
    check(`${tag}: an Alarm card titled "${TITLE}", red glyph`, /Alarm/.test(face.text) && face.text.includes(TITLE) && face.glyph === 'blocked', face);
    await p.screenshot({ path: `${out}/t152-board-${tag}.png` });
    await card.screenshot({ path: `${out}/t152-card-${tag}.png` });
    const t = await card.locator('[data-card-title]').boundingBox();
    await (phone ? p.touchscreen.tap(t.x + t.width / 2, t.y + t.height / 2) : p.mouse.click(t.x + t.width / 2, t.y + t.height / 2)); await pause(1100); await settled(p);
    const dlg = p.getByRole('dialog'), text = await dlg.innerText();
    check(`${tag}: the dialog quotes the login text, names /login, and has no Not now`,
      text.includes(ANSWER) && (await dlg.locator('code', { hasText: '/login' }).count()) >= 1 && (await dlg.getByRole('button', { name: 'Not now' }).count()) === 0, text);
    await p.screenshot({ path: `${out}/t152-open-${tag}.png` });
    check(`${tag}: no page errors`, errors.length === 0, errors);
    await ctx.close();
  }
} finally { servers.forEach(x => x.kill()); await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
process.exit(results.every(Boolean) ? 0 : 1);
