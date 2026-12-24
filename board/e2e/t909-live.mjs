#!/usr/bin/env node
// T909's live check, on the real board server (core/board/server.mjs) over a scratch project, at 1440 and 402: Proceed
// pressed on a real study, its cards queued and started with the PM's own `ringmaster next`, the count in the list as they
// land, Reviewed pressed, on disk and in the ledger, there after a reload, and Change, which brings it back.
//   node board/e2e/t909-live.mjs <this tree's built board/dist>   (board/e2e/t909-pc.sh live)
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dist = path.resolve(process.argv[2] ?? 'board/dist'), root = path.resolve(new URL('../..', import.meta.url).pathname), out = process.env.HEAVY_OUT;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't909-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel), previews = path.join(dir, 'previews');
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
const read = f => JSON.parse(fs.readFileSync(data(f), 'utf8'));
const ago = m => new Date(Date.now() - m * 60_000).toISOString();
const WIDTHS = [1440, 402];
put(data('config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: [], run: [], look: WIDTHS.map(w => ({ id: `L-hum${w}`, title: `Hum at ${w}`, what: 'Open it and say which way to go', link: `http://localhost:4790/hum-${w}/`, study: true, asked: ago(30) })) });
put(data('team-status.json'), { updated: ago(0), people: [{ who: 'PM', now: 'Reading reports', since: ago(30), next: [] }], done: [] });
for (const f of ['next.json', 'todo.json', 'taken.json', 'questions.json']) put(data(f), []);
for (const w of WIDTHS) put(path.join(previews, `hum-${w}`, 'index.html'), `<title>Hum ${w}</title>`);
put(path.join(previews, '.studies.json'), Object.fromEntries(WIDTHS.map(w => [`hum-${w}`, { project: 'proj', at: ago(35) }])));
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo], previewsDir: previews });

const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID')), RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_NOTIFY: 'off', RINGMASTER_USAGE_DIR: dir + '/usage' };
const srv = spawn('node', [path.join(root, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
const b = await chromium.launch({ executablePath: exe, headless: true });
const until = async (what, f, ms = 15000) => { for (const end = Date.now() + ms; ;) { let v; try { v = await f(); } catch {} if (v) return v; if (Date.now() > end) throw new Error('never: ' + what); await new Promise(r => setTimeout(r, 150)); } };
const mark = id => { try { return read('ideas.json')[id] ?? {}; } catch { return {}; } };
const ledger = () => fs.readFileSync(data('decided.md'), 'utf8');
/** The PM's `ringmaster next`, as a session runs it. */
const next = (...args) => { const r = spawnSync(process.execPath, [path.join(root, 'core/next.mjs'), ...args], { encoding: 'utf8', cwd: repo, env: { ...env, RINGMASTER_PROJECT: repo } }); assert.equal(r.status, 0, r.stderr); };
const land = id => put(data('taken.json'), read('taken.json').map(t => (t.id === id ? { ...t, finished: { at: ago(0), by: 'merge' } } : t)));

async function run(width) {
  const phone = width === 402, id = `study:hum-${width}`, ctx = await b.newContext({ viewport: { width, height: phone ? 874 : 900 }, deviceScaleFactor: 2, colorScheme: 'light', isMobile: phone, hasTouch: phone }), p = await ctx.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error('page error', width, e); process.exitCode = 1; });
  const open = async () => { await p.goto(new URL(`?mode=light&tab=idea&idea=${encodeURIComponent(id)}`, base).href, { waitUntil: 'load' }); await p.locator('#rm-startup').waitFor({ state: 'detached' }); await p.locator(`[data-pane="chat"][data-idea="${id}"]`).waitFor(); await p.waitForTimeout(1200); };
  const press = async l => { await (phone ? l.tap() : l.click()); await p.waitForTimeout(700); };
  const to = async n => { if (phone) await press(p.locator('[data-pills] button').nth(n)); }; // 0 the list, 1 the chat
  const row = p.locator(`[data-ideas=active] [data-id="${id}"]`), badge = async want => { await until(`${width}: ${want}`, async () => (await row.locator('[data-badge]').innerText()) === want); console.log(width, want); };
  try {
    await open();
    await press(p.locator('[data-verdict=proceed]'));
    await until('Proceed on disk', () => mark(id).verdict?.how === 'proceed');
    await to(0); await badge('Building · no cards yet');
    const add = words => { next('add', words, '--category', 'feature', '--idea', id); return read('next.json').at(-1).id; };
    const one = add(`Hum step 1 at ${width}`), two = add(`Hum step 2 at ${width}`);
    await badge('Building · 0 of 2 landed');
    next('take', one); land(one);
    await badge('Building · 1 of 2 landed');
    assert.equal(await row.locator('[data-idea-reviewed]').count(), 0, 'no Reviewed yet');
    next('take', two); land(two);
    await badge('Built: review it');
    if (out) await p.screenshot({ path: `${out}/live-built-${width}.png` });
    await press(row.locator('[data-idea-reviewed]'));
    const r = await until('Reviewed on disk', () => mark(id).verdict?.reviewed);
    await row.waitFor({ state: 'detached' });
    assert.match(ledger(), new RegExp(`${r.id}.*Reviewed`));
    await open(); await to(0); assert.equal(await row.count(), 0, 'still out of Ideas after a reload');
    await to(1); await p.locator('[data-verdict-reviewed]').waitFor();
    console.log(width, 'Reviewed: out of Ideas, its ledger line', ledger().split('\n').find(l => l.includes(r.id)));
    await press(p.locator('[data-verdict-change]'));
    await until('taken back on disk', () => mark(id).verdict && !mark(id).verdict.reviewed);
    assert.ok(!ledger().includes(r.id), 'its ledger line is gone'); assert.equal(mark(id).verdict.how, 'proceed');
    await to(0); await badge('Built: review it');
  } catch (e) { process.exitCode = 1; console.error('FAIL', width, '·', e.message.split('\n').slice(0, 6).join(' | ')); if (out) await p.screenshot({ path: `${out}/failed-${width}.png` }).catch(() => {}); }
  await ctx.close();
}
try { for (const w of WIDTHS) await run(w); if (!process.exitCode) console.log('live ok'); }
finally { await b.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
