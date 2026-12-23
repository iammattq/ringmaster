// The preview's own check (t874-pc.sh preview): served from a subfolder as the previews server does, on a phone, a task is
// sent from a rule by taps, its card shows the rule, and its link goes back to it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright-core';

const site = path.resolve(process.argv[2]), TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
const srv = http.createServer((q, r) => { const f = path.join(site, decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/^\/preview\/t874\//, '') || 'index.html'); if (!f.startsWith(site) || !fs.existsSync(f)) { r.writeHead(404).end(); return; } r.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }).end(fs.readFileSync(f)); });
await new Promise(d => srv.listen(0, '127.0.0.1', d));
const b = await chromium.launch({ executablePath: [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p)) });
try {
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage(), tap = async l => { await l.tap(); await p.waitForTimeout(700); };
  p.setDefaultTimeout(8000); p.on('pageerror', e => { console.error('page error', e.message); process.exitCode = 1; });
  await p.goto(`http://127.0.0.1:${srv.address().port}/preview/t874/?tab=knowledge&doc=light-and-mirrors`);
  await tap(p.locator('[data-doc-rule="quarter-turns"] [data-rule-words]'));
  await tap(p.locator('.rm-doc-foot button', { hasText: /^Task$/ }));
  await p.locator('[data-rule-box] textarea').fill('Turn it both ways'); await tap(p.getByRole('button', { name: 'Send the task' }));
  await tap(p.locator('[data-doc-tabs] [role=tab]', { hasText: 'Contents' }));
  assert.equal(await p.locator('[data-sent]').count(), 4);
  await tap(p.locator('[data-sent]', { hasText: 'Turn it both ways' }).locator('[data-opens]'));
  assert.match(await p.locator('[data-from-rule]').first().innerText(), /quarter at a time[\s\S]*Open the rule in Light and mirrors/);
  await tap(p.locator('[data-from-rule] a').first());
  await p.waitForFunction(() => document.activeElement?.dataset.docRule === 'quarter-turns');
  console.log('preview ok');
} finally { await b.close(); srv.close(); }
