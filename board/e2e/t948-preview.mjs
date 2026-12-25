// T948's page to look at: the sample build has no server, so the documents of data.json (t948.mjs) answer in the page.
//   node t948-preview.mjs <data.json> <built>      then ?set=tool|game
import assert from 'node:assert/strict';
import fs from 'node:fs';

const [data, built] = process.argv.slice(2), page = `${built}/index.html`, html = fs.readFileSync(page, 'utf8');
assert.equal(html.split('<head>').length, 2);
const js = `(() => { const sets = ${JSON.stringify(JSON.parse(fs.readFileSync(data, 'utf8'))).replaceAll('<', '\\u003c')}, q = new URLSearchParams(location.search), real = window.fetch.bind(window);
  const { domains, documents } = sets[q.get('set')] ?? sets.tool;
  window.fetch = (u, o) => (String(u?.url ?? u).includes('/api/knowledge-docs') ? Promise.resolve(new Response(JSON.stringify({ ok: true, domains, documents }), { headers: { 'content-type': 'application/json' } })) : real(u, o)); })();`;
fs.writeFileSync(page, html.replace('<head>', () => `<head><script>${js}</script>`));
