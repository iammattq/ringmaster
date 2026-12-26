#!/usr/bin/env node
// T803's live check: the real board server over a scratch project, and Chromium's virtual authenticator as the designer's
// key, at 1440 (a USB key) and 390 (a phone's own passkey): each registers on /keys and shows its own code there, the
// command has only the keys ticked by their codes and is what is saved, then Merge asks for a touch at once (no Undo wait) and its signature is on the record; a touch that doesn't come
// sends nothing, and pressed again in the trial it goes without; past the cut-over the board says those wait, and one touch
// on /keys confirms them.
//   node board/e2e/t803.mjs <this tree's built board/dist>   (board/e2e/t803-pc.sh)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pressKeys, signedPress } from '../../core/press-sign.mjs';

const dist = path.resolve(process.argv[2] ?? 'board/dist'), root = path.resolve(new URL('../..', import.meta.url).pathname), out = process.env.HEAVY_OUT;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't803-live-'))), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel), keyed = path.join(dir, 'etc/press-keys.json');
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const rows = f => { try { return fs.readFileSync(data(f), 'utf8').trim().split('\n').map(l => JSON.parse(l)); } catch { return []; } };
const answers = () => { try { return JSON.parse(fs.readFileSync(data('decisions-answers.json'), 'utf8')); } catch { return {}; } };
const HEAD = '0123456789abcdef0123456789abcdef01234567', at = new Date(Date.now() - 600_000).toISOString();
// [width, its key's name, its transport, its two cards]
const RUNS = [[1440, 'USB key', 'usb', 'T1', 'T2'], [390, 'Phone', 'internal', 'T3', 'T4']];
const item = t => ({ id: `D-${t}m`, title: `Merge ${t}?`, q: `${t} passed its review.`, rec: 'Merge', options: ['Merge', 'Hold'], branch: `feature/${t.toLowerCase()}-x`, head: HEAD, asked: at });
const items = RUNS.flatMap(r => [item(r[3]), item(r[4])]);
put(data('config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: items, look: [], run: [] });
put(data('team-status.json'), { updated: at, people: [{ who: 'PM', now: 'Reading reports', since: at, next: [] }], done: [] });
// a queued task: a project with none opens on Ideas (T960), not on Build and Deploy where the merges wait
put(data('next.json'), [{ id: 'T9', text: 'A task in the queue', at }]);
put(data('todo.json'), []);
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo] });
fs.mkdirSync(path.dirname(keyed)); fs.chmodSync(path.dirname(keyed), 0o755);

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID'));
const srv = spawn('node', [path.join(root, 'test/helpers/keyed-board.mjs'), keyed], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_DIST: dist }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server ended'))); });
const b = await chromium.launch({ executablePath: exe, headless: true });
const until = async (what, f, ms = 10000) => { for (const end = Date.now() + ms; ;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error('never: ' + what); await new Promise(r => setTimeout(r, 100)); } };
const shot = async (p, name) => { if (out) await p.screenshot({ path: path.join(out, name + '.png') }); };
const project = { project: repo, data: path.dirname(data('x')) };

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
  return { p, phone, width, name };
}
async function press({ p, phone, width }, first, second) {
  const tap = async l => { await (phone ? l.tap() : l.click()); };
  await p.goto(base + '?mode=dark', { waitUntil: 'load' });
  await p.locator('#rm-startup').waitFor({ state: 'detached' });
  await p.waitForTimeout(1200);
  await tap(p.locator('.fy-bar'));
  await p.waitForTimeout(900);
  const front = p.locator('.fy-deck-card[data-depth="0"]'), merge = front.locator('button.fy-more-opt[data-letter="a"]');
  // walks the deck to an item's card: only the front one takes a press
  const goTo = async t => { for (let i = 0; i < 8 && !(await front.innerText()).includes(`Merge ${t}?`); i++) { await p.keyboard.press('ArrowDown'); await p.waitForTimeout(500); } assert.match(await front.innerText(), new RegExp(`Merge ${t}\\?`)); };
  await goTo(first);
  const t0 = Date.now();
  await tap(merge);
  await until(`${first} answered`, () => answers()[`D-${first}m`] === 'Merge');
  const took = Date.now() - t0, keys = pressKeys({ file: keyed, owner: process.getuid() });
  assert.ok(took < 4000, `a touch skips the 5 s Undo wait (${took} ms)`);
  const it = items.find(x => x.id === `D-${first}m`), got = signedPress(project, { id: it.id, words: 'Merge', item: it, branch: it.branch, head: HEAD }, keys);
  assert.ok(got.ok, got.why);
  console.log(`ok   ${width}: Merge on ${first} asked for the key at once and is signed (${took} ms)`);
  // the touch doesn't come: nothing goes
  await p.evaluate(() => { navigator.credentials.get = async () => { throw new DOMException('no touch', 'NotAllowedError'); }; });
  await p.waitForTimeout(1000);
  await goTo(second);
  await tap(merge);
  await p.getByText('Your key wasn’t touched').first().waitFor();
  await p.waitForTimeout(700);
  await shot(p, `cancelled-${width}`);
  assert.ok(!(`D-${second}m` in answers()), 'a cancelled touch approves nothing');
  // pressed again in the trial, on the full card that opened with the reason: it goes, marked as unsigned
  await tap(p.locator('[role=dialog]').getByRole('button', { name: /Merge$/ }).first());
  await until(`${second} answered`, () => answers()[`D-${second}m`] === 'Merge');
  const bare = rows('answer-presses.jsonl').findLast(r => r.status === 'received' && r.ids.includes(`D-${second}m`));
  assert.equal(bare.unsigned, 'cancelled');
  assert.deepEqual(bare.lines?.map(l => [l.id, l.words]), [[`D-${second}m`, 'Merge']]); // from the designer's own page, so the confirm list can tick it
  console.log(`ok   ${width}: ${second}'s touch cancelled sent nothing; pressed again, it went without, and the record says so`);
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
  await press(pages[0], 'T1', 'T2');
  await press(pages[1], 'T3', 'T4');
  // the cut-over passes with two approvals still unsigned: the board's bell says so, and one touch on /keys confirms them
  const saved = JSON.parse(fs.readFileSync(keyed, 'utf8'));
  put(keyed, { ...saved, cutover: { [repo]: new Date(Date.now() - 1000).toISOString() } }); fs.chmodSync(keyed, 0o644);
  for (const [i, { p, phone, width }] of pages.entries()) {
    const tap = async l => { await (phone ? l.tap() : l.click()); }, left = 2 - i;
    await p.goto(base + 'keys?project=proj&mode=dark', { waitUntil: 'load' });
    await p.locator('#rm-startup').waitFor({ state: 'detached' });
    await until(`${left} listed`, async () => (await p.locator('[data-open]').count()) === left);
    await p.waitForTimeout(400);
    // the laptop leaves T4 out; the phone confirms it after
    if (!i) await tap(p.locator('[data-open="D-T4m"] label'));
    await p.waitForTimeout(500); // the tick's fade
    await shot(p, `open-${width}`);
    await tap(p.getByRole('button', { name: 'Confirm 1' }));
    await until('confirmed', async () => (await p.locator('[data-open]').count()) === left - 1);
    const t = i ? 'T4' : 'T2', it = items.find(x => x.id === `D-${t}m`), keys = pressKeys({ file: keyed, owner: process.getuid() });
    const got = signedPress(project, { id: it.id, words: 'Merge', item: it, branch: it.branch, head: HEAD }, keys);
    assert.ok(got.ok, got.why);
    console.log(`ok   ${width}: ${t}, approved without a touch, is confirmed with one on /keys`);
    if (i) continue;
    await p.goto(base + '?mode=dark', { waitUntil: 'load' });
    await p.locator('#rm-startup').waitFor({ state: 'detached' });
    await p.locator('[data-notify]').first().click();
    await p.getByText('1 approval waits for a touch of your key.').waitFor();
    assert.equal(await p.getByRole('link', { name: 'Look at them' }).getAttribute('href'), '/keys?project=proj');
    await p.waitForTimeout(500);
    await shot(p, `notice-${width}`);
    console.log('ok   the board says one approval waits, and links to it');
  }
  console.log('live ok');
} catch (e) { process.exitCode = 1; console.error('FAIL', e.message.split('\n').slice(0, 8).join(' | ')); for (const c of b.contexts()) for (const [i, p] of c.pages().entries()) await shot(p, `fail-${b.contexts().indexOf(c)}-${i}`).catch(() => {}); }
finally { await b.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
