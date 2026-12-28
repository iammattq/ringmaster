// T983: a phone's passkey as the only key. Run from the repo root on the PC (t983-pc.sh, which builds the board).
//   node board/e2e/t983.mjs              keys-<width>-<mode>-after.png into HEAVY_OUT, then the designer's test steps
//   node board/e2e/t983.mjs <root>       the befores alone, from main's built tree at <root>
//   node board/e2e/t983.mjs steps        the test steps alone
// The steps, as a phone would do them: `ringmaster phone` approves it, /keys at the tailnet address makes its passkey, the
// laptop's page at localhost ticks it by its code, and the command shown there saves it. Then, with it saved (T1085): Merge
// goes with one press on the phone and at localhost, no key asked for, past a cut-over too; and a computer that asks to
// join is let in by that passkey and by nothing less. Stand-ins: Chromium's virtual authenticator for the phone's own, an
// https proxy with `tailscale serve`'s headers (as t957.mjs), Tailscale's CLI, `ssh -G`, and a `sudo` that runs the save
// command in a scratch folder.
import { chromium, devices } from 'playwright-core';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';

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
const env = { ...clean, HEAVY_SSH: `${dir}/ssh`, HOME: dir, RINGMASTER_CONFIG: `${dir}/machine.json`, RINGMASTER_HARNESS: `${dir}/h`, RINGMASTER_STATE: `${dir}/state`, RINGMASTER_STATE_ROOT: `${dir}/state`, RINGMASTER_CLAUDE_SESSIONS: `${dir}/sessions`, RINGMASTER_BOARD_DIST: `${root}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: `${dir}/usage` };
let server, proxy, browser;

async function start() {
  const pc = net.createServer(c => c.on('error', () => {})); // where the new computer's ssh would answer
  await new Promise(r => pc.listen(0, '127.0.0.1', r)); pc.unref();
  put(`${dir}/ssh`, `#!/bin/sh\necho hostname 127.0.0.1\necho port ${pc.address().port}\n`, 0o755);
  server = spawn(process.execPath, [`${root}/test/helpers/keyed-board.mjs`, keyed], { cwd: dir, env, stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise((ok, no) => { let t = ''; server.stdout.on('data', d => { t += d; const m = /localhost:(\d+)/.exec(t); if (m) ok(Number(m[1])); }); server.once('exit', c => no(new Error(`board exited ${c}`))); });
  put(`${dir}/tailscale`, `#!/bin/sh
case "$1 $2" in
  "status --json") echo '${JSON.stringify({ BackendState: 'Running', Self: { DNSName: HOST + '.' } })}' ;;
  "serve status") echo '${JSON.stringify({ TCP: { 443: { HTTPS: true } }, Web: { [`${HOST}:443`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } } })}' ;;
  "whois --json") echo '${JSON.stringify({ Node: { StableID: 'n-workshop', Name: 'workshop.example-tail.ts.net.', Addresses: ['100.64.0.9/32'], Hostinfo: { OS: 'linux' } }, UserProfile: { LoginName: 'sam@example.test' } })}' ;;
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
    if (!main) for (const t of ['A key here lets a new computer join. Nothing else asks for it.', 'won’t work at localhost', 'Add a backup: a second phone or a USB key', 'can’t tell what kind of key']) assert.ok((await p.locator('main').innerText()).includes(t), `${w}: ${t}`);
    await p.waitForTimeout(400);
    if (out) await p.screenshot({ path: `${out}/keys-${w}-${m}-${main ? 'before' : 'after'}.png`, animations: 'disabled', caret: 'hide' });
    await p.context().close();
  }
  say(`/keys pictured at 390 and 1440, light and dark (${main ? 'before' : 'after'})`);
}

const answers = () => { try { return JSON.parse(fs.readFileSync(`${data}/decisions-answers.json`, 'utf8')); } catch { return {}; } };
const lastPress = id => fs.readFileSync(`${data}/answer-presses.jsonl`, 'utf8').trim().split('\n').map(l => JSON.parse(l)).findLast(r => r.status === 'received' && r.ids.includes(id));
const rung = () => execFileSync('find', [dir, '-name', 'bell.jsonl'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean).flatMap(f => fs.readFileSync(f, 'utf8').trim().split('\n').map(l => JSON.parse(l)));
/** Presses Merge on an item from the board's own deck of questions. */
async function merge(p, url, t, tapped, then) {
  const tap = l => (tapped ? l.tap() : l.click());
  await p.goto(`${url}?mode=dark`);
  await ready(p);
  await p.waitForTimeout(1200);
  await tap(p.locator('.fy-bar'));
  await p.waitForTimeout(900);
  const front = p.locator('.fy-deck-card[data-depth="0"]');
  for (let i = 0; i < 8 && !(await front.innerText()).includes(`Merge ${t}?`); i++) { await p.keyboard.press('ArrowDown'); await p.waitForTimeout(500); }
  assert.match(await front.innerText(), new RegExp(`Merge ${t}\\?`));
  then();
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

  // every ask for a key from here on is counted; at localhost the browser couldn't use the phone's anyway
  for (const p of [phone, desk]) await p.addInitScript(() => { const c = navigator.credentials, get = c.get.bind(c); window.asks = 0; c.get = o => { window.asks++; return window.untouched ? Promise.reject(new DOMException('no touch', 'NotAllowedError')) : get(o); }; });
  const once = async (p, url, t, tapped, where) => {
    const sent = [], note = q => { if (/\/api\/(action|touch)$/.test(new URL(q.url()).pathname)) sent.push([new URL(q.url()).pathname, q.postDataJSON()]); };
    await merge(p, url, t, tapped, () => p.on('request', note));
    await until(`${t} answered`, () => answers()[`D-${t}m`] === 'Merge');
    p.off('request', note);
    const row = lastPress(`D-${t}m`), of = sent.filter(([at, a]) => at === '/api/touch' || a.id === `D-${t}m`);
    assert.equal(of.length, 1, JSON.stringify(of)); assert.equal(await p.evaluate(() => window.asks), 0);
    assert.equal(rung().findLast(b => b.id === `D-${t}m`)?.designer, true, 'the bell says whose press it was');
    for (const k of ['signed', 'unsigned', 'tray']) assert.ok(!(k in row) && !(k in of[0][1]), k);
    say(`${where}: Merge goes with one press and one request, no key asked for, and its row has no signature`);
  };
  await once(phone, REMOTE, 'T1', true, 'the phone');
  await once(desk, local, 'T2', false, 'localhost');
  put(keyed, { ...JSON.parse(fs.readFileSync(keyed, 'utf8')), cutover: { [proj]: new Date(Date.now() - 1000).toISOString() } });
  await once(desk, local, 'T3', false, 'localhost, past a cut-over');

  // a new computer asks, as join.sh does. Its code alone, or a touch that doesn't come, lets nothing in
  const approved = `${dir}/state/.computers/approved.json`, asked = await new Promise((ok, no) => {
    const q = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/join', headers: { host: HOST, 'x-forwarded-for': '100.64.0.9', 'x-forwarded-proto': 'https', 'content-type': 'application/json' } }, r => r.once('data', d => ok({ status: r.statusCode, code: /^code (\S+)/.exec(d)?.[1], text: String(d) })));
    q.on('error', no); q.end(JSON.stringify({ v: 1, key: `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${'B'.repeat(43)}` }));
  });
  assert.equal(asked.status, 200, asked.text); assert.ok(asked.code, asked.text);
  await phone.goto(`${REMOTE}?mode=dark`); await ready(phone);
  await phone.locator('[data-menu-button]').tap(); await phone.locator('[data-menu-row="settings"]').tap();
  await phone.locator('[data-asking]').tap();
  const go = phone.getByRole('button', { name: 'Approve with your key' }), replies = [];
  phone.on('response', a => { if (a.url().endsWith('/api/computers/approve')) replies.push(a.status()); });
  await phone.getByLabel(/^Code shown on/).fill(asked.code);
  await phone.evaluate(() => { window.untouched = true; });
  await go.tap(); await phone.getByText('Your key wasn’t touched, so nothing was approved').waitFor();
  assert.deepEqual(replies, [428]); assert.ok(!fs.existsSync(approved));
  say('a new computer: its code with no touch gets a 428, and nothing is approved');
  await phone.evaluate(() => { window.untouched = false; });
  await go.tap(); await phone.getByRole('heading', { name: 'workshop is approved' }).waitFor();
  assert.deepEqual(replies, [428, 428, 200]); assert.equal(JSON.parse(fs.readFileSync(approved, 'utf8')).length, 1);
  say('with the phone’s passkey it is let in');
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
