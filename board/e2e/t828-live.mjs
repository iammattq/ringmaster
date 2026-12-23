#!/usr/bin/env node
// T828's live round trip, on the real board server (core/board/server.mjs) over a scratch project: T5 is eng1's, done
// and sent back by the landing queue, and eng1 has left. This tree's page, phone (390, touch) and desktop (1440, mouse), dark, in turn:
// the card pressed on the Flow map, then the face it holds open: its dialog says why it stopped. A message sent there is
// on the card's thread on disk, and its answer comes back into the open dialog. The answer is a stand-in's (RINGMASTER_CLAUDE),
// so no Claude runs. No pictures; it prints what was sent and what the server kept.
//   node board/e2e/t828-live.mjs <this tree's built board/dist>   (board/e2e/t828-pc.sh live)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { show } from './flow-lib.mjs';

const dist = path.resolve(process.argv[2] ?? 'board/dist'), root = path.resolve(new URL('../..', import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't828-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel);
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
const ago = m => new Date(Date.now() - m * 60_000).toISOString();
put(data('config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: [], look: [], run: [] });
put(data('team-status.json'), { updated: ago(0), people: [{ who: 'PM', now: 'Reading reports', since: ago(30), next: [] }], done: [] });
for (const f of ['todo', 'next', 'questions']) put(data(f + '.json'), []);
put(data('ids.json'), { last: { T: 5, Q: 0, F: 0, D: 0 }, queued: {}, done: {} });
put(data('taken.json'), [{ id: 'T5', text: 'Sort the settings page', at: ago(40), who: 'eng1' }]);
put(data('inbox/eng1.jsonl'), [{ at: ago(30), kind: 'progress', text: 'T5 step 1: the groups' }, { at: ago(20), kind: 'done', text: 'T5: the settings page is sorted', branch: 'feature/t5-settings' }].map(l => JSON.stringify(l) + '\n').join(''));
put(path.join(dir, 'state/proj/held-merges.json'), [{ branch: 'feature/t5-settings', codes: ['T5'], at: ago(15), back: { why: '2 tests failed', at: ago(9) } }]);
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo] });
put(path.join(dir, 'claude'), `#!/usr/bin/env node
process.stdin.resume(); setTimeout(() => { console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Two tests failed in its landing.', session_id: 's1', total_cost_usd: 0 })); process.exit(0); }, 500);
`, 0o755);

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID'));
const srv = spawn('node', [path.join(root, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', RINGMASTER_CLAUDE: dir + '/claude', RINGMASTER_USAGE_DIR: dir + '/usage' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
const thread = () => { const all = fs.readdirSync(path.join(repo, '.ringmaster'), { recursive: true }).map(String).find(f => /T5\.jsonl$/.test(f) && !f.startsWith('inbox')); return all ? fs.readFileSync(data(all), 'utf8').trim().split('\n').map(l => JSON.parse(l)) : []; };

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  const state = await (await fetch(base + 'api/state')).json();
  console.log('the server says of T5:', JSON.stringify([state.progress?.stages?.T5, state.holders?.T5, state.waiting]));
  for (const width of [390, 1440]) {
    const phone = width === 390;
    const p = await b.newPage({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, colorScheme: 'dark' });
    p.setDefaultTimeout(10000);
    p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
    await p.goto(new URL('?mode=dark&tab=project', base).href, { waitUntil: 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await show(p, 'Flow');
    await p.waitForSelector('.flow-map .stop');
    await p.waitForTimeout(3000);
    const press = async l => { const r = await l.boundingBox(), at = [r.x + r.width / 2, r.y + r.height / 2]; await (phone ? p.touchscreen.tap(...at) : p.mouse.click(...at)); };
    await press(p.locator('.flow-map .lane-chip:has([data-chip="T5"]) .car'));
    const face = p.locator('[data-flow-pinned="T5"]'), dialog = p.locator('[role="dialog"][aria-modal="true"]');
    await face.waitFor();
    await p.waitForTimeout(300);
    await press(face);
    await dialog.waitFor();
    assert.match(await dialog.locator('[data-stopped] > p').first().textContent(), /^Landing failed/, `${width}: why it stopped`);
    const words = `Why did it stop? (${width})`, box = dialog.locator('textarea').first();
    if (phone) await dialog.locator('[data-card-chat-open]').click();
    await box.fill(words);
    await dialog.getByRole('button', { name: 'Send', exact: true }).click();
    await dialog.getByText('Two tests failed in its landing.').nth(phone ? 0 : 1).waitFor({ timeout: 20000 });
    const kept = thread().map(l => [l.from, l.text]);
    console.log(width, 'sent', JSON.stringify(words), '· the thread on disk:', JSON.stringify(kept));
    assert.deepEqual(kept.slice(-2), [['you', words], ['host', 'Two tests failed in its landing.']]);
    await p.close();
  }
  console.log('live ok');
} finally {
  await b.close();
  srv.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
