// T987: a new computer asks to join, and is approved with a key. Run from board/ on the PC (t987-pc.sh builds the board).
//   node e2e/t987.mjs           <frame>-<width>-<mode>-after.png into HEAVY_OUT
//   node e2e/t987.mjs <root>    main's tree at <root>: its Settings and its Add a computer, before
// The real board server, the real join request and a real signature, checked by the server: the browser's own virtual key
// (Chromium's WebAuthn) holds a key the server's list has. A phone (390) opens the board at its Tailscale address, through
// a stand-in for `tailscale serve`; the desktop (1440) at localhost. Stand-ins: Tailscale's CLI, `ssh -G`, the keys' file
// (root's own), and in the browser the line to paste, since a working copy has no release to make one from.
// frames: settings, add (these two before too); request, signing, approved; wrong, gone, and still (390 only).
// Also with no picture: Escape at the key's question, and /join through the board's own service worker (sw.js).
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { chromium, devices as kinds } from 'playwright-core';
import { joinLine } from '../../core/join/line.mjs';

const out = process.env.HEAVY_OUT, main = process.argv[2], root = main ?? path.resolve('..');
const HOST = 'studio.example-tail.ts.net', ELSEWHERE = 'elsewhere.example', LINE = joinLine({ commit: '0123456789abcdef'.repeat(3).slice(0, 40), sum: '0123456789abcdef'.repeat(4), host: HOST, key: `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${'Example'.repeat(6)}0` });
const KEY = c => `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${c.repeat(43)}`;
const tmp = fs.realpathSync.native(fs.mkdtempSync('/tmp/t987-'));
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o755 }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v)); fs.chmodSync(f, mode ?? 0o644); };
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT|HEAVY)_/.test(k)));
const stops = [];
execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', `/CN=${HOST}`, '-addext', `subjectAltName=DNS:${HOST},DNS:${ELSEWHERE}`, '-keyout', `${tmp}/tls.key`, '-out', `${tmp}/tls.crt`], { stdio: 'ignore' });
const tls = { key: fs.readFileSync(`${tmp}/tls.key`), cert: fs.readFileSync(`${tmp}/tls.crt`) };
const spki = crypto.createHash('sha256').update(new crypto.X509Certificate(tls.cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');

/** A board of its own, with its projects, its phone, its key and the computers Tailscale knows. */
async function board(id, phone) {
  const dir = `${tmp}/${id}`, at = f => `${dir}/${f}`, token = crypto.randomBytes(32).toString('base64url');
  for (const p of ['pottery-shop', 'field-notes', 'recipe-box']) {
    put(at(`${p}/.ringmaster/config.json`), { name: p });
    put(at(`${p}/.ringmaster/team-status.json`), { updated: 'x', people: [], done: [] });
  }
  put(at('machine.json'), { designer: 'Sam', computer: 'studio', pc: 'pc', projects: [at('pottery-shop'), at('field-notes'), at('recipe-box')], remoteHost: HOST, tailscale: { cli: at('tailscale') } }, 0o600);
  const pc = net.createServer(c => c.on('error', () => {}));
  await new Promise(r => pc.listen(0, '127.0.0.1', r));
  stops.push(() => pc.close());
  put(at('ssh'), `#!/bin/sh\necho hostname 127.0.0.1\necho port ${pc.address().port}\n`, 0o755);
  const seen = new Date().toISOString();
  put(at('state/.devices/devices.json'), [{ id: 'd1', hash: crypto.createHash('sha256').update(token).digest('hex'), name: 'iPhone, Safari', added: '2026-12-12T12:00:00Z', seen }], 0o600);
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }), cred = crypto.randomBytes(16);
  for (const [ip, name] of [['100.64.0.9', 'workshop'], ['100.64.0.10', 'attic'], ['100.64.0.1', 'studio']])
    put(at(`who/${ip}`), { Node: { StableID: `n-${name}`, Name: `${name}.example-tail.ts.net.`, Addresses: [`${ip}/32`], Hostinfo: { OS: 'linux' } }, UserProfile: { LoginName: 'sam@example.test' } });
  // the helper's own server reads the keys' file it's given; the rest is the board's
  const server = spawn(process.execPath, [`${root}/test/helpers/keyed-board.mjs`, at('etc/press-keys.json')], { cwd: at('pottery-shop'), stdio: ['ignore', 'pipe', 'inherit'], env: { ...clean, HOME: dir, RINGMASTER_CONFIG: at('machine.json'), RINGMASTER_HARNESS: at('h'), RINGMASTER_STATE: at('state'), RINGMASTER_STATE_ROOT: at('state'),
    RINGMASTER_CLAUDE_SESSIONS: at('sessions'), RINGMASTER_USAGE_DIR: at('usage'), RINGMASTER_BOARD_DIST: `${root}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', HEAVY_SSH: at('ssh'), HEAVY_LOCK_DIR: at('locks') } });
  stops.push(() => new Promise(r => { server.removeAllListeners('exit'); if (server.exitCode !== null) return r(); server.once('exit', r); server.kill(); }));
  const port = await new Promise((ok, no) => {
    let t = '';
    server.stdout.on('data', d => { t += d; const m = /http:\/\/localhost:(\d+)/.exec(t); if (m) ok(Number(m[1])); });
    server.on('exit', c => no(new Error('board exited ' + c + ' ' + t)));
  });
  const origin = phone ? `https://${HOST}` : `http://localhost:${port}`;
  const entry = o => ({ id: cred.toString('base64url'), name: 'iPhone', origin: o, alg: -7, publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64url') });
  put(at('etc/press-keys.json'), { keys: phone ? [entry(origin)] : [entry(origin), { ...entry(`https://${HOST}`), id: crypto.randomBytes(16).toString('base64url') }] });
  put(at('tailscale'), `#!/bin/sh
case "$1 $2" in
  "status --json") echo '${JSON.stringify({ BackendState: 'Running', Self: { DNSName: HOST + '.' } })}' ;;
  "serve status") echo '${JSON.stringify({ TCP: { 443: { HTTPS: true } }, Web: { [`${HOST}:443`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } } })}' ;;
  "whois --json") cat "${dir}/who/$3" ;;
  *) exit 64 ;;
esac
`, 0o755);
  /** As `tailscale serve` passes a request on. */
  const passed = (headers, from) => ({ ...headers, host: HOST, 'x-forwarded-for': from, 'x-forwarded-proto': 'https' });
  let front = 0;
  const joined = []; // each load of /join: what the browser says of it, and the answer's status
  if (phone) {
    const s = https.createServer(tls, (q, r) => {
      if (q.headers.host === ELSEWHERE) { r.writeHead(200, { 'content-type': 'text/html' }); return r.end(`<a href="https://${HOST}/join">x</a><img src="https://${HOST}/join?img"><script src="https://${HOST}/join?script"></script>`); }
      if (q.url.startsWith('/join')) r.on('finish', () => joined.push([q.url, ...['dest', 'mode', 'site'].map(k => q.headers[`sec-fetch-${k}`]), r.statusCode].join(' ')));
      const b = http.request({ host: '127.0.0.1', port, method: q.method, path: q.url, headers: passed(q.headers, '100.64.0.2') }, a => { r.writeHead(a.statusCode, a.headers); a.pipe(r); });
      b.on('error', () => r.destroy()); q.pipe(b);
    });
    s.on('upgrade', (q, c, head) => {
      const b = net.connect(port, '127.0.0.1', () => { b.write(`${q.method} ${q.url} HTTP/1.1\r\n${Object.entries(passed(q.headers, '100.64.0.2')).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`); b.write(head); b.pipe(c); c.pipe(b); });
      for (const x of [b, c]) x.on('error', () => { b.destroy(); c.destroy(); });
    });
    await new Promise(r => s.listen(0, '127.0.0.1', r));
    front = s.address().port;
    stops.push(() => { s.closeAllConnections(); s.close(); });
  }
  /** A new computer's request, as join.sh sends it: { status, code, all } where `all` is the whole reply once it's over. */
  const ask = (from, key) => new Promise((ok, no) => {
    const q = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/join', headers: passed({ 'content-type': 'application/json' }, from) }, r => {
      let t = ''; const all = new Promise(end => r.on('close', () => end(t)));
      r.on('data', d => { if (!t) ok({ status: r.statusCode, code: /^code (\S+)/.exec(d)?.[1], all }); t += d; });
    });
    q.on('error', no); q.end(JSON.stringify({ v: 1, key }));
  });
  const state = from => new Promise((ok, no) => http.get({ host: '127.0.0.1', port, path: '/api/state', headers: passed({}, from) }, r => { r.resume(); ok(r.statusCode); }).on('error', no));
  return { origin, front, joined, token, ask, state, saved: at('state/.computers/approved.json'), key: { credentialId: cred.toString('base64'), isResidentCredential: false, rpId: new URL(origin).hostname, privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'), signCount: 1 } };
}

async function run(w, m) {
  const phone = w < 500, b = await board(`${w}-${m}`, phone);
  // a browser each: the Tailscale name leads to that board's own front
  const browser = await chromium.launch({ executablePath, args: phone ? [`--host-resolver-rules=MAP ${HOST}:443 127.0.0.1:${b.front},MAP ${ELSEWHERE}:443 127.0.0.1:${b.front}`, `--ignore-certificate-errors-spki-list=${spki}`] : [] });
  stops.push(() => browser.close());
  const { defaultBrowserType, ...iPhone } = kinds['iPhone 13'];
  const ctx = await browser.newContext({ ...(phone ? { ...iPhone, viewport: { width: w, height: 844 } } : { viewport: { width: w, height: 900 } }), deviceScaleFactor: 2, colorScheme: m, reducedMotion: 'reduce' });
  if (phone) await ctx.addCookies([{ name: '__Host-ringmaster', value: b.token, url: b.origin, secure: true, httpOnly: true, sameSite: 'Strict' }]);
  await ctx.addInitScript(t => { try { localStorage.setItem('theme', t); } catch {} }, m);
  // the virtual key answers at once: the page's question waits here for the picture, then goes to it
  await ctx.addInitScript(() => {
    const c = navigator.credentials, get = c.get.bind(c);
    c.get = async o => { await new Promise(ok => { window.touched = ok; }); return get(o).finally(() => { window.signed = true; }); };
  });
  await ctx.route(/\/api\/computers\?line=/, r => r.fulfill({ json: { ok: true, line: LINE } }));
  const p = await ctx.newPage(), title = t => p.getByRole('heading', { name: t, level: 1 }).waitFor().catch(async e => { throw new Error(`${w} ${m}: no “${t}”; the page says: ${await p.locator('.settings main').innerText()}`, { cause: e }); }), press = t => p.locator('.settings').getByRole('button', { name: t, exact: true }).click();
  p.setDefaultTimeout(10_000);
  p.on('pageerror', e => { console.error('page error', w, m, e.message); process.exitCode = 1; });
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: phone ? 'internal' : 'usb', hasResidentKey: phone, hasUserVerification: phone, isUserVerified: true, automaticPresenceSimulation: true } });
  await cdp.send('WebAuthn.addCredential', { authenticatorId, credential: b.key });

  const shot = async (frame, only) => {
    await p.evaluate(() => document.fonts.ready);
    const [wide, view, dark] = await p.evaluate(() => { const s = document.querySelector('.settings'); return [s.scrollWidth, s.clientWidth, document.documentElement.classList.contains('dark')]; });
    assert.ok(wide <= view, `${frame} ${w}: nothing runs off the side (${wide} in ${view})`);
    assert.equal(dark, m === 'dark', `${frame} ${w} is ${m}`);
    if (phone) for (const x of await p.locator('.settings main button:visible, .settings main .join-pick label:visible').all()) { const box = await x.boundingBox(); if (box.height < 44) console.log('under 44 px:', frame, await x.textContent(), Math.round(box.height)); }
    if (only && !only.includes(`${w}-${m}`)) return;
    // the screen scrolls by itself: the window is made as tall as what's in it
    const { width, height } = p.viewportSize(), tall = await p.evaluate(() => { const s = document.querySelector('.settings'), top = s.querySelector('main'); top.style.paddingTop = getComputedStyle(top).paddingTop; return s.scrollHeight; });
    await p.setViewportSize({ width, height: Math.max(height, tall) });
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${out}/${frame}-${w}-${m}-${main ? 'before' : 'after'}.png`, animations: 'disabled', caret: 'hide' });
    await p.setViewportSize({ width, height });
    await p.evaluate(() => { document.querySelector('.settings main').style.paddingTop = ''; });
  };
  const PAIR = ['390-light', '1440-dark'];

  await p.goto(b.origin);
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  if (phone) { await p.locator('[data-menu-button]').click(); await p.locator('[data-menu-row="settings"]').click(); await p.locator('[data-menu-overlay]').waitFor({ state: 'detached' }); }
  else await p.getByRole('button', { name: 'Settings' }).click();
  await p.locator('[data-computer="pc"]').waitFor();
  if (main) {
    await shot('settings', PAIR);
    await press('Add a computer');
    await p.locator('.add-project-runs').getByText('curl').first().waitFor();
    return shot('add', PAIR);
  }
  await press('Add a computer');
  await p.locator('.add-project-runs').getByText('curl').first().waitFor();
  await shot('add', PAIR);

  // the new computer asks, and the page asks for its code
  const one = await b.ask('100.64.0.9', KEY('B'));
  assert.equal(one.status, 200);
  await title('workshop asks to join');
  assert.ok(!(await p.locator('.settings').textContent()).includes(one.code), 'the board doesn’t show the code');
  const code = p.getByLabel('Code shown on workshop'), go = p.getByRole('button', { name: 'Approve with your key' });
  const box = name => p.locator('.join-pick').getByRole('checkbox', { name });
  assert.deepEqual([await box('pottery-shop').isChecked(), await box('field-notes').isChecked()], [true, false]);
  assert.ok(await go.isDisabled());
  await code.fill('AAA-AAA'); await go.click();
  await p.getByText('That isn’t the code on workshop. 4 tries left.').waitFor();
  await shot('wrong', PAIR);
  await code.fill(one.code.toLowerCase());
  await p.locator('.join-pick').getByText('field-notes').click();
  assert.ok(await box('field-notes').isChecked());
  await shot('request');
  await go.click();
  await title('Touch your key');
  assert.ok(!fs.existsSync(b.saved), 'nothing is approved before the touch');
  // left with Escape: the touch that comes after it is made, and approves nothing
  let sent = 0;
  p.on('request', q => { if (q.url().endsWith('/api/computers/approve')) sent++; });
  await p.keyboard.press('Escape');
  await title('Settings');
  await p.evaluate(() => window.touched());
  await p.waitForFunction(() => window.signed);
  await p.waitForTimeout(300);
  assert.equal(sent, 0, 'a touch after Escape isn’t sent');
  assert.ok(!fs.existsSync(b.saved), 'and approves nothing');
  await p.locator('[data-asking]').click();
  await title('workshop asks to join');
  await code.fill(one.code); await p.locator('.join-pick').getByText('field-notes').click(); await go.click();
  await title('Touch your key');
  await shot('signing');
  await p.evaluate(() => window.touched());
  await title('workshop is approved');
  await shot('approved');
  const said = await one.all;
  assert.match(said, /\napproved pottery-shop, field-notes\n$/);
  assert.equal(JSON.parse(fs.readFileSync(b.saved)).length, 1);
  assert.equal(await b.state('100.64.0.9'), 403, 'the approved computer still can’t open the board');

  // another asks while Settings is open, and isn't theirs
  await press('Back to Settings');
  assert.equal(await p.locator('[data-computer="n-workshop"] .state').textContent(), 'Trying it out');
  const two = await b.ask('100.64.0.10', KEY('C'));
  await p.locator('[data-asking]').waitFor();
  await shot('settings', PAIR);
  await p.locator('[data-asking]').click();
  await title('attic asks to join');
  await press('Not mine');
  await title('The request is gone');
  await shot('gone', PAIR);
  assert.match(await two.all, /\nno refused\n$/);
  assert.equal(await (await b.ask('100.64.0.10', KEY('C'))).all, 'no day\n');

  // the approved one asks again, and isn't theirs: what it was approved for stands, and the page says so
  await press('Back to Settings');
  const three = await b.ask('100.64.0.9', KEY('B'));
  await p.locator('[data-asking]').click();
  await title('workshop asks to join');
  assert.deepEqual([await box('pottery-shop').isChecked(), await box('field-notes').isChecked(), await box('recipe-box').isChecked()], [true, true, false]);
  await press('Not mine');
  await p.getByText('workshop is still approved for pottery-shop, field-notes.').waitFor();
  await shot('still', ['390-light', '390-dark']);
  assert.match(await three.all, /\nno refused\n$/);

  // /join in a browser that has the board's service worker, typed and from a link on another site; and what else that site tries
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => navigator.serviceWorker.controller || new Promise(ok => navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true }))));
  const q = await ctx.newPage();
  const opens = async go => {
    const [r] = await Promise.all([q.waitForResponse(r => r.url() === `${b.origin}/join` && r.request().isNavigationRequest(), { timeout: 10_000 }), go()]);
    await q.locator('[data-join-page]').waitFor({ state: 'attached', timeout: 5000 }).catch(async () => { throw new Error(`/join shows: ${await q.locator('body').innerText()}; ${JSON.stringify(b.joined)}`); });
    assert.deepEqual([r.fromServiceWorker(), r.status()], [true, 200]);
  };
  await opens(() => q.goto(`${b.origin}/join`));
  if (phone) {
    await q.goto(`https://${ELSEWHERE}/`);
    await opens(() => q.locator('a').click());
    console.log(`${w} ${m}: /join: ${b.joined.join('; ')}`);
    for (const k of ['img', 'script']) assert.match(b.joined.find(j => j.startsWith(`/join?${k} `)) ?? '', / no-cors cross-site 403$/);
  }
  await q.close();
  console.log(`${w} ${m}: asked, approved with the key at ${phone ? 'the Tailscale address' : 'localhost'}, told so; another refused for a day`);
}

try {
  const went = await Promise.allSettled([390, 1440].flatMap(w => ['light', 'dark'].map(m => run(w, m))));
  for (const r of went) if (r.status === 'rejected') { process.exitCode = 1; console.error('FAILED', r.reason.stack); }
} finally {
  for (const s of stops.reverse()) await s();
  fs.rmSync(tmp, { recursive: true, force: true });
}
