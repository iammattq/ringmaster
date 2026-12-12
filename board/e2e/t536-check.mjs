// T536's two frames (one job on the PC, t536-pc.sh):
//   node e2e/t536-check.mjs <out> <dist-sample> [<notes dir>]
// 1. The Release dialog's last line on the sample build: "When it's tagged, its notes are saved to
//    knowledge/releases/<version>.md and the Done group links there." (release-dialog-notes-1440-dark.png).
// 2. A notes file opened from the board's address: the real server (core/board/server.mjs) over a stand-in project
//    with a private knowledge base, GET /api/knowledge?slug=releases/<version> (notes-file-1440-dark.png) and
//    releases/index (notes-index-1440-dark.png); every other path under the folder refused. The notes are <notes dir>'s
//    (real ones, saved untracked in the tree), else written here by `ringmaster release notes --backfill` on an
//    invented three-version plan.
// PASS or FAIL each into <out>/results.txt; exits non-zero on a FAIL.
import { chromium } from 'playwright-core';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [outArg, distArg, notesArg] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t536-check.mjs <out> <dist-sample> [<notes dir>]'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), core = path.join(here, '../../core');
const out = path.resolve(outArg), dist = path.resolve(distArg);
fs.mkdirSync(out, { recursive: true });
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const check = (n, ok, info) => results.push(`${ok ? 'PASS' : 'FAIL'} ${n}${!ok && info !== undefined ? ' ' + JSON.stringify(info) : ''}`);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };

// the sample page, served as files
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const sample = `http://127.0.0.1:${server.address().port}/`;

// the stand-in project: a repo with three tags, a private knowledge base, and its notes
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't536-'));
const proj = path.join(tmp, 'proj'), data = f => path.join(proj, '.ringmaster', f);
const git = (date, ...a) => execFileSync('git', ['-C', proj, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', env: { ...process.env, ...(date ? { GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } : {}) } });
fs.mkdirSync(proj, { recursive: true });
git(null, 'init', '-q', '-b', 'main');
put(path.join(proj, '.gitignore'), '.ringmaster/\n');
git(null, 'add', '.gitignore');
for (const [subject, date, tag] of [['start', '2026-11-20T08:00:00Z'], ['Merge t1: one (T1)', '2026-11-20T09:00:00Z', 'v0.1.0'], ['Merge t2: two (T2)', '2026-11-21T09:00:00Z', 'v0.1.1'], ['Merge t3: three (T3)', '2026-11-22T09:00:00Z', 'v0.2.0']]) {
  git(date, 'commit', '-q', '--allow-empty', '-m', subject);
  if (tag) git(date, 'tag', '-a', tag, '-m', tag);
}
put(data('config.json'), { name: 'proj', dataDir: '.ringmaster', knowledge: 'private' });
put(data('decisions.json'), { decide: [], look: [], run: [] });
put(data('team-status.json'), { updated: new Date().toISOString(), people: [{ who: 'PM' }], done: [
  'v0.2.0 released: 3 features and fixes', 'The lantern lights the whole room (T3, D-T3m, eng1)', 'Fix: the door no longer sticks in the rain (T5, eng2)', 'A map you can fold (T4, L-T4, eng3)',
  'v0.1.1 released: 1 feature or fix', 'Fix: the compass points north again (T2, eng1)',
  'v0.1.0 released: 1 feature or fix', 'A first room to walk around (T1, eng2)'] });
put(data('releases.json'), [{ version: 'v0.1.0', items: [], status: 'tagged', at: '2026-11-20T09:00:00.000Z' }, { version: 'v0.1.1', items: [], status: 'tagged', at: '2026-11-21T09:00:00.000Z' }, { version: 'v0.2.0', items: [], status: 'tagged', at: '2026-11-22T09:00:00.000Z' }]);
put(path.join(tmp, 'machine.json'), { projects: [proj] });
const env = { ...process.env, RINGMASTER_PROJECT: proj, RINGMASTER_STATE: path.join(tmp, 'state', 'proj'), RINGMASTER_STATE_ROOT: path.join(tmp, 'state'), RINGMASTER_CONFIG: path.join(tmp, 'machine.json'), RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: path.join(tmp, 'usage'), TZ: 'UTC' };
let version = 'v0.2.0';
if (notesArg) {
  // real notes, as the backfill wrote them: copied in, the newest version opened
  fs.cpSync(path.resolve(notesArg), data('knowledge/releases'), { recursive: true });
  const vs = fs.readdirSync(data('knowledge/releases')).map(n => /^(v\d+\.\d+\.\d+)\.md$/.exec(n)?.[1]).filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  version = vs.at(-1);
  check(`the real notes are in: ${vs.length} versions, the newest ${version}`, vs.length > 0);
} else {
  const said = execFileSync('node', [path.join(core, 'release.mjs'), 'notes', '--backfill'], { env, cwd: proj, encoding: 'utf8' });
  check('the backfill wrote three notes files and the index', /wrote 3 notes files and the index/.test(said), said);
}
put(data('secret.txt'), 'not knowledge\n');

const srv = spawn('node', [path.join(core, 'board/server.mjs'), '--read-only', '--project', proj], { env: { ...env, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });

let b;
try {
  b = await chromium.launch({ executablePath: exe, headless: true });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark' });
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));

  // 1. the Release dialog's new line
  await p.goto(sample + '?unreleased=15&release&mode=dark', { waitUntil: 'networkidle' });
  const dialog = p.getByRole('dialog');
  await dialog.first().waitFor({ timeout: 20000 }).catch(() => errors.push('no dialog after 20 s'));
  await p.waitForFunction(() => !document.getElementById('rm-startup'), null, { timeout: 15000 }).catch(() => errors.push('startup page still up after 15 s'));
  await pause(600);
  await dialog.locator('[data-dialog-scroll]').first().evaluate(e => { e.scrollTop = e.scrollHeight; }).catch(() => {});
  await pause(300);
  const line = dialog.locator('[data-release-notes]');
  const words = ((await line.first().textContent({ timeout: 3000 }).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
  check('the Release dialog ends on where its notes go', /^When it's tagged, its notes are saved to knowledge\/releases\/v\d+\.\d+\.\d+\.md and the Done group links there\.$/.test(words), words);
  check('…and the line is on screen, under the command', await line.first().isVisible().catch(() => false));
  await p.screenshot({ path: `${out}/release-dialog-notes-1440-dark.png` });

  // 2. a notes file, and the index, from the board's address
  const url = slug => `${base}api/knowledge?project=proj&slug=${slug}`;
  const r = await p.goto(url(`releases/${version}`), { waitUntil: 'networkidle' });
  const body = await p.locator('body').innerText();
  check(`GET /api/knowledge?slug=releases/${version} serves the notes as plain text`, r.status() === 200 && /^text\/plain/.test(r.headers()['content-type'] ?? '') && body.includes(`# ${version}`) && body.startsWith('---\ntype: release\n---'), { status: r.status(), body: body.slice(0, 120) });
  check('…with no board bracket left on a line (no decision, no member)', !/^- .*(D-T|L-T|\beng\d)/m.test(body));
  await p.screenshot({ path: `${out}/notes-file-1440-dark.png` });
  const i = await p.goto(url('releases/index'), { waitUntil: 'networkidle' });
  const index = await p.locator('body').innerText();
  check('GET /api/knowledge?slug=releases/index serves the index, the newest version first', i.status() === 200 && index.includes('# Releases') && !!index.split('\n').find(l => l.startsWith('- '))?.startsWith(`- [${version}](${version}.md)`), index.slice(0, 200));
  await p.screenshot({ path: `${out}/notes-index-1440-dark.png` });
  for (const slug of ['releases/../secret', 'releases/..%2F..%2Fsecret.txt', '../secret', 'other/v0.1.0', 'releases/sub/v0.1.0', `releases/${version}.md`, 'releases', 'releases/v9.9.9']) {
    const s = (await ctx.request.get(url(slug))).status();
    check(`refused: slug=${slug}`, s === 404, s);
  }
} catch (e) { errors.push(String(e?.stack ?? e)); }
finally { await b?.close(); srv.kill(); server.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
for (const e of errors) results.push(`FAIL error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
