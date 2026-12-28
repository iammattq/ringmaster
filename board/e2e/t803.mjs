#!/usr/bin/env node
// T803's live check: the real board server over a scratch project, and Chromium's virtual authenticator as the designer's
// key, at 1440 (a USB key) and 390 (a phone's own passkey): each registers on /keys and shows its own code there, and the
// command has only the keys ticked by their codes and is what is saved. What a saved key is asked for: t983.mjs.
//   node board/e2e/t803.mjs <this tree's built board/dist>   (board/e2e/t803-pc.sh)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dist = path.resolve(process.argv[2] ?? 'board/dist'), root = path.resolve(new URL('../..', import.meta.url).pathname), out = process.env.HEAVY_OUT;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't803-live-'))), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel), keyed = path.join(dir, 'etc/press-keys.json');
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
// [width, its key's name, its transport]
const RUNS = [[1440, 'USB key', 'usb'], [390, 'Phone', 'internal']], at = new Date().toISOString();
put(data('config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: [], look: [], run: [] });
put(data('team-status.json'), { updated: at, people: [{ who: 'PM', now: 'Reading reports', since: at, next: [] }], done: [] });
put(data('next.json'), []);
put(data('todo.json'), []);
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo] });
fs.mkdirSync(path.dirname(keyed)); fs.chmodSync(path.dirname(keyed), 0o755);

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID'));
const srv = spawn('node', [path.join(root, 'test/helpers/keyed-board.mjs'), keyed], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_DIST: dist }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server ended'))); });
const b = await chromium.launch({ executablePath: exe, headless: true });
const until = async (what, f, ms = 10000) => { for (const end = Date.now() + ms; ;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error('never: ' + what); await new Promise(r => setTimeout(r, 100)); } };
const shot = async (p, name) => { if (out) await p.screenshot({ path: path.join(out, name + '.png') }); };

async function open([width, name, transport]) {
  const phone = width < 500, ctx = await b.newContext({ viewport: { width, height: phone ? 844 : 900 }, colorScheme: 'dark', isMobile: phone, hasTouch: phone }), p = await ctx.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error('page error', width, e); process.exitCode = 1; });
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport, hasResidentKey: transport === 'internal', hasUserVerification: transport === 'internal', isUserVerified: true, automaticPresenceSimulation: true } });
  await p.goto(base + 'keys?mode=dark', { waitUntil: 'load' });
  await p.locator('#rm-startup').waitFor({ state: 'detached' });
  await p.getByLabel('Name').fill(name);
  await p.getByRole('button', { name: 'Add this key' }).click();
  await p.locator(`[data-key="${name}"]`).waitFor();
  return { p, width, name };
}
try {
  const pages = [await open(RUNS[0]), await open(RUNS[1])];
  const [{ p }] = pages;
  await p.locator('[data-key="Phone"]').waitFor(); // the phone's key, on the laptop's page without a reload
  // each device shows its own key's code; the laptop ticks the two that match, and until then there is no command
  assert.equal(await p.locator('[data-save-command]').count(), 0);
  for (const x of pages) {
    const code = await x.p.locator(`[data-made="${x.name}"] .type-code`).innerText(), row = p.locator(`[data-key="${x.name}"]`);
    assert.match(code, /^([0-9A-F]{4} ){3}[0-9A-F]{4}$/);
    assert.ok((await row.innerText()).includes(code), `${x.name}'s code is the one its device shows`);
    await row.locator('label').click();
  }
  // a link that names a key to save puts none in the command: only a tick does
  const rogue = await p.context().newPage(), own = new URL(p.url());
  own.searchParams.append('save', await pages[1].p.locator('[data-made="Phone"] .type-code').innerText());
  await rogue.goto(own.href); await rogue.locator('[data-key="Phone"]').waitFor(); await rogue.waitForTimeout(500);
  assert.equal(await rogue.locator('[data-save-command]').count(), 0);
  await rogue.close();
  await until('both keys on the command', async () => /USB key[\s\S]*Phone/.test(await p.locator('[data-save-command]').innerText().catch(() => '')));
  // a key unticked is out of the command at once, while the board hasn't answered yet
  const phone = p.locator('[data-key="Phone"] label'), asks = u => u.pathname === '/api/press-keys';
  await p.route(asks, r => r.abort());
  await phone.click();
  await until('no command for the ticks before', async () => (await p.locator('[data-save-command]').count()) === 0);
  await p.unroute(asks);
  await phone.click();
  await until('both keys on the command again', async () => /USB key[\s\S]*Phone/.test(await p.locator('[data-save-command]').innerText().catch(() => '')));
  await p.waitForTimeout(500);
  for (const x of pages) await shot(x.p, `keys-${x.width}`);
  // what the command would write, as root would
  const command = await p.locator('[data-save-command]').innerText(), json = /<<'EOF'[^\n]*\n([\s\S]*)\nEOF/.exec(command)[1];
  put(keyed, JSON.parse(json)); fs.chmodSync(keyed, 0o644);
  await until('both saved', async () => (await p.getByText('· saved').count()) === 2);
  assert.equal(await p.locator('[data-save-command]').count(), 0);
  console.log('ok   both keys made on /keys, and the command shown there saves them');
  console.log('live ok');
} catch (e) { process.exitCode = 1; console.error('FAIL', e.message.split('\n').slice(0, 8).join(' | ')); for (const c of b.contexts()) for (const [i, p] of c.pages().entries()) await shot(p, `fail-${b.contexts().indexOf(c)}-${i}`).catch(() => {}); }
finally { await b.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
