// T1056: the Ringmaster a new computer finds in t1056-run.py's network, in a container of its own: the real board and the
// real `ringmaster join-line`, on a port of their own, and in front of them a stand-in for `tailscale serve`. GitHub is a
// stand-in too (git and curl here): one public commit, bbbb…, with this checkout's join.sh.
//   node /h/releases/scratch/board/e2e/t1056-studio.mjs     the release's own folder: join-line only works from one
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { keyFile, passkey } from '../../test/helpers/passkey.ts';

const ROOT = path.resolve(import.meta.dirname, '../..'), HOST = 'studio.example-tail.ts.net', at = f => `/scratch/${f}`;
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), typeof v === 'string' ? v : JSON.stringify(v), { mode }); };
put('shop/.ringmaster/config.json', { name: 'pottery-shop' });
put('shop/.ringmaster/team-status.json', { updated: 'x', people: [], done: [] });
put('dist/index.html', '<!doctype html>');
put('machine.json', { designer: 'Sam', computer: 'studio', projects: [at('shop')], remoteHost: HOST, tailscale: { cli: at('bin/tailscale') } }, 0o600);
put('state/.devices/devices.json', [{ id: 'a1', hash: 'a1'.repeat(32), name: 'iPhone, Safari', added: '2026-12-12T12:00:00Z', seen: '2026-12-12T12:00:00Z' }], 0o600);
const keys = keyFile(at(''), { v: 1, keys: [passkey('ES256', `https://${HOST}`).entry] }).file;
put('whois.json', { Node: { StableID: 'n9', Name: 'workshop.example-tail.ts.net.', Addresses: ['100.64.0.9/32'], Hostinfo: { OS: 'linux' } }, UserProfile: { LoginName: 'sam@example.test' } });
put('status.json', { BackendState: 'Running', Self: { DNSName: `${HOST}.` } });
put('bin/tailscale', `#!/bin/sh\ncase "$1 $2" in "status --json") cat ${at('status.json')} ;; "serve status") cat ${at('serve.json')} ;; "whois --json") cat ${at('whois.json')} ;; *) exit 64 ;; esac\n`, 0o755);
put('bin/git', `#!/bin/sh\ncase "$*" in *ls-remote*) printf '%s\\trefs/heads/main\\n' ${'b'.repeat(40)} ;; *) exec /usr/bin/git "$@" ;; esac\n`, 0o755);
put('bin/curl', `#!/bin/sh\ncase "$*" in */${'b'.repeat(40)}/core/join/join.sh) cat ${ROOT}/core/join/join.sh ;; *) exit 22 ;; esac\n`, 0o755);

const board = spawn(process.execPath, [`${ROOT}/test/helpers/keyed-board.mjs`, keys], {
  cwd: at('shop'), stdio: ['ignore', 'pipe', 'inherit'],
  env: { PATH: `${at('bin')}:${process.env.PATH}`, HOME: at('home'), RINGMASTER_CONFIG: at('machine.json'), RINGMASTER_HARNESS: at('h'), RINGMASTER_STATE: at('state'), RINGMASTER_STATE_ROOT: at('state'), RINGMASTER_BOARD_DIST: at('dist'), RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', HEAVY_LOCK_DIR: at('locks') },
});
board.on('exit', code => { console.log('board exited', code); process.exit(1); });
const port = await new Promise(ok => { let t = ''; board.stdout.on('data', d => { t += d; const m = /localhost:(\d+)/.exec(t); if (m) ok(Number(m[1])); }); });
put('serve.json', { TCP: { 443: { HTTPS: true } }, Web: { [`${HOST}:443`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } } });
// what `tailscale serve` adds: who asked, and that it was HTTPS
http.createServer((req, res) => {
  console.log(req.method, req.url);
  const on = http.request({ host: '127.0.0.1', port, method: req.method, path: req.url, headers: { ...req.headers, host: HOST, 'x-forwarded-for': '100.64.0.9', 'x-forwarded-proto': 'https' } }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  on.on('error', () => res.destroy()); res.on('close', () => on.destroy()); req.pipe(on);
}).listen(80, () => console.log('ready'));
