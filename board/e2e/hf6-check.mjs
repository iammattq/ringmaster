#!/usr/bin/env node
// HF6: a member's permission prompt on the board (core/permission.mjs puts it on the queue as a run item with Allow /
// Deny). Desktop 1440 and phone 402, each on a fresh fixture server whose Your work holds the permission item first and
// the sample's own run item: the card reads "eng3 asks: <command>"; its dialog shows the whole command, Allow and Deny
// (no Done) and the notes box; Deny with notes posts one answer "Deny: <notes>" and the card leaves. Captures Your work
// closed and the dialog open into <out>. On the PC (a browser), after the page is built (hf6.sh):
//   node e2e/hf6-check.mjs <out>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(process.argv[2] ?? 'hf6-out');
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hf6-check-'));
const s = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
// the permission item the preview's ?permission shows too
const ASK = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'permission.json'), 'utf8'));
const COMMAND = ASK.commands[0];
// the permission item and the sample's run item only, no alarms ahead of them: the phone's pile shows the ask on top
s.queue = { ...s.queue, decide: [], look: [], run: [ASK, ...(s.queue.run ?? [])] };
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
    const actions = []; p.on('request', r => { if (r.url().endsWith('/api/action') && r.method() === 'POST') actions.push(JSON.parse(r.postData() ?? '{}')); });
    await p.goto(base, { waitUntil: 'networkidle' });
    await pause(1200); await settled(p);
    const section = p.locator('section[aria-label="Your work"]').first();
    const press = loc => (phone ? loc.tap() : loc.click());
    const card = section.locator(`[data-stack-card="${ASK.id}"]`);
    check(`${label}: the ask is a card in Your work, titled with the member and the command`, (await card.count()) === 1 && (await card.innerText()).includes('eng3 asks: rm board/node_modules node_modules'), await card.innerText().catch(() => ''));
    await p.screenshot({ path: `${out}/hf6-closed-${label}.png`, fullPage: !phone });

    await press(card.locator('[data-card-title]')); await pause(1100); await settled(p);
    const dialog = p.getByRole('dialog');
    const text = await dialog.innerText();
    check(`${label}: its dialog shows the whole command`, text.includes(COMMAND), text);
    const btn = name => dialog.getByRole('button', { name, exact: true });
    check(`${label}: Allow and Deny, and no Done`, (await btn('Allow').count()) === 1 && (await btn('Deny').count()) === 1 && (await btn('Done').count()) === 0);
    check(`${label}: the notes box says a Deny's notes reach eng3`, text.includes('eng3 is told why'), text);
    await dialog.locator('textarea').fill('use git clean in the worktree instead');
    await p.screenshot({ path: `${out}/hf6-open-${label}.png` });
    await press(btn('Deny')); await pause(1200); await settled(p);
    const answers = (await state()).answers;
    check(`${label}: Deny posts one answer with the notes`, actions.length === 1 && actions[0].kind === 'answer' && answers[ASK.id] === 'Deny: use git clean in the worktree instead', { actions, answers });
    check(`${label}: the card leaves Your work`, (await section.locator(`[data-stack-card="${ASK.id}"]`).count()) === 0);
    check(`${label}: no page errors`, errors.length === 0, errors);
    await p.close();
  }
} finally {
  await b.close();
  servers.forEach(x => x.kill());
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(results.length && results.every(Boolean) ? 0 : 1);
