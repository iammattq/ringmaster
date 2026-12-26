// T1056: pictures of the installer's own words in a terminal, from what a bare Ubuntu computer showed (t1056-run.py).
//   cd board && node e2e/t1056-terminal.mjs <frames.json>     terminal-<frame>-after.png into HEAVY_OUT
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
try {
  const p = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 1000, height: 300 } });
  for (const [name, text] of JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))) {
    await p.setContent(`<!doctype html><style>body{margin:0;display:inline-block;background:#16161a}pre{margin:0;padding:24px;color:#e6e6e8;font:14px/1.5 monospace;white-space:pre-wrap;width:110ch}</style><pre>${esc(text)}</pre>`);
    await p.locator('body').screenshot({ path: `${process.env.HEAVY_OUT}/terminal-${name}-after.png` });
  }
} finally { await browser.close(); }
