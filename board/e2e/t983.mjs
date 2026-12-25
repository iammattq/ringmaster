// T983: a phone's passkey as the only approval key. Run from the repo root on the PC (t983-pc.sh, which builds the board).
//   node board/e2e/t983.mjs              keys-<width>-<mode>-after.png into HEAVY_OUT, then the designer's test steps
//   node board/e2e/t983.mjs <root>       the befores alone, from main's built tree at <root>
//   node board/e2e/t983.mjs steps        the test steps alone
// The steps, as a phone would do them: `ringmaster phone` approves it, /keys at the tailnet address makes its passkey, the
// laptop's page at localhost ticks it by its code, the command shown there saves it, Merge on the phone is signed by it,
// and the commands in the report say so. Then localhost: it can't use that passkey, and what is pressed there goes unsigned
// in the trial and is refused after the cut-over. Three stand-ins: Chromium's virtual authenticator for the phone's own,
// an https proxy with `tailscale serve`'s headers (as t957.mjs), and a `sudo` that runs the save command in a scratch folder.
import { chromium, devices } from 'playwright-core';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { promisify } from 'node:util';
import { pressKeys, signedPress } from '../../core/press-sign.mjs';

const alone = process.argv[2] === 'steps', main = alone ? '' : process.argv[2], repo = path.resolve(new URL('../..', import.meta.url).pathname), root = main ? path.resolve(main) : repo, out = process.env.HEAVY_OUT;
const HOST = 'laptop.example-tail.ts.net', REMOTE = `https://${HOST}/`, HEAD = '0123456789abcdef0123456789abcdef01234567';
const dir = fs.realpathSync.native(fs.mkdtempSync('/tmp/t983-')), proj = `${dir}/proj`, data = `${proj}/.ringmaster`, keyed = `${dir}/etc/press-keys.json`;
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const say = t => console.log('ok  ', t);
const until = async (what, f, ms = 10_000) => { for (const end = Date.now() + ms; ;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error('never: ' + what); await new Promise(r => setTimeout(r, 100)); } };

const at = new Date(Date.now() - 600_000).toISOString();
const items = ['T1', 'T2', 'T3'].map(t => ({ id: `D-${t}m`, title: `Merge ${t}?`, q: `${t} passed its review.`, rec: 'Merge', options: ['Merge', 'Hold'], branch: `feature/${t.toLowerCase()}-x`, head: HEAD, asked: at }));
put(`${data}/config.json`, { name: 'proj' });
put(`${data}/decisions.json`, { decide: items, look: [], run: [] });
put(`${data}/team-status.json`, { updated: at, people: [{ who: 'PM', now: 'Reading reports', since: at, next: [] }], done: [] });
put(`${data}/next.json`, [{ id: 'T9', text: 'A task in the queue', at }]); // a project with none opens on Ideas (T960)
put(`${data}/todo.json`, []);
put(`${dir}/machine.json`, { designer: 'Sam', projects: [proj], remoteHost: HOST, tailscale: { cli: `${dir}/tailscale` } }, 0o600);
fs.mkdirSync(`${dir}/bin`);
put(`${dir}/bin/sudo`, '#!/bin/sh\n[ "$1" = install ] && { eval "last=\\${$#}"; exec install -d -m 755 "$last"; }\nexec "$@"\n', 0o755);
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', `/CN=${HOST}`, '-addext', `subjectAltName=DNS:${HOST}`, '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`], { stdio: 'ignore' });

const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT)_/.test(k) && k !== 'INVOCATION_ID'));
const env = { ...clean, HOME: dir, RINGMASTER_CONFIG: `${dir}/machine.json`, RINGMASTER_HARNESS: `${dir}/h`, RINGMASTER_STATE: `${dir}/state`, RINGMASTER_STATE_ROOT: `${dir}/state`, RINGMASTER_CLAUDE_SESSIONS: `${dir}/sessions`, RINGMASTER_BOARD_DIST: `${root}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: `${dir}/usage` };
let server, proxy, browser;

async function start() {
  server = spawn(process.execPath, [`${root}/test/helpers/keyed-board.mjs`, keyed], { cwd: dir, env, stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise((ok, no) => { let t = ''; server.stdout.on('data', d => { t += d; const m = /localhost:(\d+)/.exec(t); if (m) ok(Number(m[1])); }); server.once('exit', c => no(new Error(`board exited ${c}`))); });
  put(`${dir}/tailscale`, `#!/bin/sh
case "$1 $2" in
  "status --json") echo '${JSON.stringify({ BackendState: 'Running', Self: { DNSName: HOST + '.' } })}' ;;
  "serve status") echo '${JSON.stringify({ TCP: { 443: { HTTPS: true } }, Web: { [`${HOST}:443`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } } })}' ;;
  *) exit 64 ;;
esac
`, 0o755);
  const on = req => ({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: { ...req.headers, 'x-forwarded-for': '100.64.0.2', 'x-forwarded-host': HOST, 'x-forwarded-proto': 'https' } });
  proxy = https.createServer({ key: fs.readFileSync(`${dir}/key.pem`), cert: fs.readFileSync(`${dir}/cert.pem`) }, (req, res) => {
    const r = http.request(on(req), a => { res.writeHead(a.statusCode, a.headers); a.pipe(res); });
    r.on('error', () => res.destroy());
    req.pipe(r);
  });
  proxy.on('upgrade', (req, socket) => {
    const r = http.request(on(req));
    r.on('upgrade', (a, s, first) => {
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(a.headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`);
      socket.write(first); // the board's first message can come with the handshake: without it the page has no key, and its press waits
      for (const x of [s, socket]) x.on('error', () => { s.destroy(); socket.destroy(); });
      s.pipe(socket).pipe(s);
    });
    r.on('response', () => socket.destroy());
    r.on('error', () => socket.destroy());
    r.end();
  });
  await new Promise(r => proxy.listen(0, '127.0.0.1', r));
  browser = await chromium.launch({ executablePath, args: [`--host-resolver-rules=MAP ${HOST}:443 127.0.0.1:${proxy.address().port}`, '--ignore-certificate-errors'] });
  return { port, local: `http://localhost:${port}/` };
}
async function profile(width, mode) {
  const { defaultBrowserType, ...iPhone } = devices['iPhone 13'];
  const ctx = await browser.newContext({ ...(width < 500 ? { ...iPhone, viewport: { width, height: 844 } } : { viewport: { width, height: 900 } }), deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', ignoreHTTPSErrors: true });
  const p = await ctx.newPage();
  p.setDefaultTimeout(10_000);
  p.on('pageerror', e => { console.error('page error', width, mode, e.message); process.exitCode = 1; });
  return p;
}
const ready = p => p.locator('#rm-startup').waitFor({ state: 'detached' });

/** Lets a phone's browser in as the designer does: `ringmaster phone`, and the address in its QR code. */
async function pair(p, port) {
  const { stdout } = await promisify(execFile)(`${repo}/bin/ringmaster`, ['phone'], { env: { ...env, RINGMASTER_BOARD_PORT: String(port), RINGMASTER_OS: 'linux' } });
  await p.goto(`${REMOTE}pair#${/^code (\w{4}-\w{4})$/m.exec(stdout)[1].replace('-', '')}`);
  await p.locator('header').first().waitFor();
}

async function pictures({ port, local }) {
  const pages = await Promise.all([390, 1440].flatMap(w => ['light', 'dark'].map(async m => ({ w, m, p: await profile(w, m) }))));
  for (const { w, m, p } of pages) {
    if (w < 500) await pair(p, port);
    await p.goto(`${w < 500 ? REMOTE : local}keys?mode=${m}`);
    await ready(p);
    await p.getByRole('button', { name: 'Add this key' }).waitFor();
    await p.evaluate(() => document.fonts.ready);
    const [wide, view, dark, tall, high] = await p.evaluate(() => { const k = document.querySelector('[data-keys-page]'); return [document.documentElement.scrollWidth, innerWidth, document.documentElement.classList.contains('dark'), k.scrollHeight, k.clientHeight]; });
    assert.ok(wide <= view, `${w}: nothing runs off the side`);
    assert.ok(tall <= high, `${w}: the form is on the first screen (${tall} in ${high})`);
    assert.equal(dark, m === 'dark');
    if (!main) for (const t of ['your phone or a USB key', 'won’t sign at localhost', 'Add a backup: a second phone or a USB key', 'can’t tell what kind of key']) assert.ok((await p.locator('main').innerText()).includes(t), `${w}: ${t}`);
    await p.waitForTimeout(400);
    if (out) await p.screenshot({ path: `${out}/keys-${w}-${m}-${main ? 'before' : 'after'}.png`, animations: 'disabled', caret: 'hide' });
    await p.context().close();
  }
  say(`/keys pictured at 390 and 1440, light and dark (${main ? 'before' : 'after'})`);
}

const answers = () => { try { return JSON.parse(fs.readFileSync(`${data}/decisions-answers.json`, 'utf8')); } catch { return {}; } };
const lastPress = id => fs.readFileSync(`${data}/answer-presses.jsonl`, 'utf8').trim().split('\n').map(l => JSON.parse(l)).findLast(r => r.status === 'received' && r.ids.includes(id));
/** Presses Merge on an item from the board's own deck of questions. */
async function merge(p, url, t, tapped) {
  const tap = l => (tapped ? l.tap() : l.click());
  await p.goto(`${url}?mode=dark`);
  await ready(p);
  await p.waitForTimeout(1200);
  await tap(p.locator('.fy-bar'));
  await p.waitForTimeout(900);
  const front = p.locator('.fy-deck-card[data-depth="0"]');
  for (let i = 0; i < 8 && !(await front.innerText()).includes(`Merge ${t}?`); i++) { await p.keyboard.press('ArrowDown'); await p.waitForTimeout(500); }
  assert.match(await front.innerText(), new RegExp(`Merge ${t}\\?`));
  await tap(front.locator('button.fy-more-opt[data-letter="a"]'));
}

async function steps({ port, local }) {
  const phone = await profile(390, 'dark'), desk = await profile(1440, 'dark');
  await phone.goto(`${REMOTE}keys`);
  await phone.locator('main[data-pair-page]').waitFor();
  await pair(phone, port);
  say('step: an unapproved phone gets no /keys; `ringmaster phone` and its address let it in');

  const cdp = await phone.context().newCDPSession(phone);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await phone.goto(`${REMOTE}keys?mode=dark`);
  await ready(phone);
  await phone.getByLabel('Name').fill('iPhone');
  await phone.getByRole('button', { name: 'Add this key' }).tap();
  const code = await phone.locator('[data-made="iPhone"] .type-code').innerText();
  const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
  assert.equal(credentials[0].rpId, HOST);
  say(`step: the phone's passkey is made at the tailnet address, and the phone shows its code (${code})`);

  await desk.goto(`${local}keys?mode=dark`);
  await ready(desk);
  const row = desk.locator('[data-key="iPhone"]');
  assert.ok((await row.innerText()).includes(code) && (await row.innerText()).includes(`https://${HOST}`));
  assert.equal(await desk.locator('[data-save-command]').count(), 0);
  await row.locator('label').click();
  const command = await desk.locator('[data-save-command]').innerText();
  const printed = execFileSync('sh', ['-c', command.replaceAll('/etc/ringmaster', `${dir}/etc`)], { encoding: 'utf8', env: { ...env, PATH: `${dir}/bin:${env.PATH}` } });
  assert.equal(printed, '', 'the save command prints nothing');
  const listed = execFileSync('jq', ['-r', '.keys[] | "\\(.name)  \\(.origin)"', keyed], { encoding: 'utf8' });
  assert.equal(listed, `iPhone  https://${HOST}\n`);
  await desk.getByText('· saved').waitFor();
  say(`step: ticked by its code at localhost, the command saves it and prints nothing; the check prints: ${listed.trim()}`);

  await merge(phone, REMOTE, 'T1', true);
  await until('T1 answered', () => answers()['D-T1m'] === 'Merge');
  const keys = pressKeys({ file: keyed, owner: process.getuid() });
  const got = signedPress({ project: proj, data }, { id: 'D-T1m', words: 'Merge', item: items[0], branch: items[0].branch, head: HEAD }, keys);
  assert.ok(got.ok, got.why);
  say('step: Merge pressed on the phone at the tailnet address is signed, and the signature checks');

  // the passkey itself, at localhost: the browser won't use it there, whoever asks
  const refused = await desk.evaluate(async ([rpId, id]) => {
    try { await navigator.credentials.get({ publicKey: { challenge: new Uint8Array(32), rpId, timeout: 3000, allowCredentials: [{ type: 'public-key', id: Uint8Array.from(atob(id), c => c.charCodeAt(0)) }] } }); return 'signed'; } catch (e) { return e.name; }
  }, [HOST, credentials[0].credentialId]);
  assert.equal(refused, 'SecurityError');
  await merge(desk, local, 'T2', false);
  await until('T2 answered', () => answers()['D-T2m'] === 'Merge');
  assert.equal(lastPress('D-T2m').unsigned, 'address');
  say('localhost: the browser refuses that passkey (SecurityError); in the trial Merge pressed there goes through unsigned');

  // the report's two commands
  const jq = 'select(.status=="received") | .signed.id as $i | [.at, (.ids|join(" ")), ([$k[0].keys[]|select(.id==$i).name][0] // "not signed")] | join("  ")';
  const list = execFileSync('jq', ['-r', '--slurpfile', 'k', keyed, jq, `${data}/answer-presses.jsonl`], { encoding: 'utf8' }).trim().split('\n').slice(-3);
  assert.match(list.find(l => l.includes('D-T1m')), /D-T1m {2}iPhone$/);
  assert.match(list.find(l => l.includes('D-T2m')), /D-T2m {2}not signed$/);
  const open = execFileSync(`${repo}/bin/ringmaster`, ['press-check', '--open'], { cwd: dir, encoding: 'utf8', env: { ...env, NODE_OPTIONS: `--import ${repo}/test/helpers/press-keys-hook.mjs`, TEST_PRESS_KEYS: keyed } });
  assert.ok(!open.includes('D-T1m') && open.includes('D-T2m'), open);
  say('step: the check names the key that signed each press:\n     ' + list.join('\n     '));
  say('step: ringmaster press-check --open lists the unsigned one alone:\n     ' + open.trim().split('\n').join('\n     '));

  // after the cut-over
  put(keyed, { ...JSON.parse(fs.readFileSync(keyed, 'utf8')), cutover: { [proj]: new Date(Date.now() - 1000).toISOString() } });
  await merge(desk, local, 'T3', false);
  const why = desk.getByText(/No key is registered for http:\/\/localhost/).first();
  await why.waitFor();
  assert.ok(!('D-T3m' in answers()));
  say(`localhost, after a cut-over: nothing is done, and the board says “${(await why.innerText()).trim()}”`);
  await merge(phone, REMOTE, 'T3', true);
  await until('T3 answered', () => answers()['D-T3m'] === 'Merge');
  assert.ok(lastPress('D-T3m').signed);
  say('the phone still approves after the cut-over');
}

try {
  const board = await start();
  if (!alone) await pictures(board);
  if (!main) await steps(board);
  console.log('t983 ok');
} catch (e) {
  process.exitCode = 1;
  console.error('FAIL', e.stack);
  for (const f of ['decisions-answers.json', 'answer-presses.jsonl']) try { console.error(f, fs.readFileSync(`${data}/${f}`, 'utf8')); } catch {}
  if (out) for (const [i, c] of (browser?.contexts() ?? []).entries()) for (const p of c.pages()) await p.screenshot({ path: `${out}/fail-${i}.png` }).catch(() => {});
} finally {
  await browser?.close();
  proxy?.closeAllConnections(); proxy?.close();
  if (server && server.exitCode === null) { server.removeAllListeners('exit'); await new Promise(r => { server.once('exit', r); server.kill(); }); }
  fs.rmSync(dir, { recursive: true, force: true });
}
