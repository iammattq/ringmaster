#!/usr/bin/env node
// The preview's data: a snapshot of a running board (GET /api/state), with the images its items name fetched through
// /api/file, and anything private masked: LAN addresses, home and temp paths, e-mail addresses, file:// links that
// aren't images. Writes demo-data/demo/ (git-ignored). Never committed.
//   node demo/snapshot.mjs [board url, default http://localhost:4777] [--samples]
// --samples adds the e2e sample project's items (a decide, a look with both images, a run, two to-dos, two queued lines),
// numbered S1-S7 and marked `sample: true` (the page tags them "sample"), for a preview of a board that is empty now.
// Then build the page (pnpm build:demo, on the PC) and copy the snapshot in beside it: node demo/assemble.mjs
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2), samples = args.includes('--samples');
const base = (args.find(a => !a.startsWith('--')) ?? 'http://localhost:4777').replace(/\/$/, '');
const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.join(here, '..', 'demo-data', 'demo');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const state = await (await fetch(base + '/api/state')).json();
const project = state.project?.name ?? '';
const isImage = s => /\.(png|jpe?g|webp|gif|avif)$/i.test(s ?? '');
let n = 0;
/** Fetches one image through the board and returns its path beside the page, or null. */
async function image(p) {
  const r = await fetch(`${base}/api/file?project=${encodeURIComponent(project)}&path=${encodeURIComponent(p.replace(/^file:\/\//, ''))}`);
  if (!r.ok) return null;
  const name = `${++n}-${path.basename(p).replace(/[^\w.-]/g, '_')}`;
  fs.writeFileSync(path.join(out, name), Buffer.from(await r.arrayBuffer()));
  return 'demo/' + name;
}
for (const it of [...state.queue.decide, ...state.queue.look, ...(state.queue.run ?? [])]) {
  for (const k of ['screenshot', 'target']) if (it[k]) it[k] = (await image(it[k])) ?? undefined;
  if (it.link) it.link = isImage(it.link) ? (await image(it.link)) ?? undefined : /^https?:\/\//.test(it.link) && !/localhost|127\.0\.0\.1/.test(it.link) ? it.link : undefined;
  if (it.links) {
    const kept = [];
    for (const l of it.links) {
      if (isImage(l.url)) { const u = await image(l.url); if (u) kept.push({ ...l, url: u }); }
      else if (/^https?:\/\//.test(l.url) && !/localhost|127\.0\.0\.1/.test(l.url)) kept.push(l);
    }
    it.links = kept;
  }
}

// masking, over every string in the state
const mask = s => s
  .replace(/\b(?:10|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d+\.\d+(?:\.\d+)?(?::\d+)?\b/g, '<lan address>')
  .replace(/file:\/\/\S+/g, '<local file>')
  .replace(/\/tmp\/[\w.-]+(?:\/[\w.@+-]+)*/g, '<temp folder>')
  .replace(/\/(?:home|Users)\/[\w.-]+/g, '~')
  .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, m => (m.endsWith('.png') || m.endsWith('.jpg') ? m : '<e-mail>'));
const walk = v => (typeof v === 'string' ? mask(v) : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v);
const clean = walk(state);
clean.project = { name: project, root: '/project' };
// a server started before the designer's name was set still says "the designer": the machine config has it
if (clean.designer === 'the designer') {
  try {
    const os = await import('node:os');
    const m = JSON.parse(fs.readFileSync(process.env.RINGMASTER_CONFIG || path.join(os.homedir(), '.config', 'ringmaster', 'config.json'), 'utf8'));
    if (m.designer) clean.designer = m.designer;
  } catch {}
}
clean.projects = [clean.project];
clean.environments = (clean.environments ?? []).filter(e => !/localhost|127\.0\.0\.1/.test(e.url));

if (samples) {
  const fixture = path.join(here, '..', 'e2e', 'fixture');
  const f = JSON.parse(fs.readFileSync(path.join(fixture, 'state.json'), 'utf8'));
  const at = (h) => new Date(Date.now() - h * 3600_000).toISOString();
  const mark = (x, id) => ({ ...x, id, sample: true });
  const d = f.queue.decide[0], l = f.queue.look[0], r = f.queue.run[0];
  for (const k of ['screenshot', 'target']) { const name = 'sample-' + l[k]; fs.copyFileSync(path.join(fixture, l[k]), path.join(out, name)); l[k] = 'demo/' + name; }
  delete l.link;
  clean.queue.decide = [...clean.queue.decide, mark(d, 'S1')];
  clean.queue.look = [...clean.queue.look, mark(l, 'S2')];
  clean.queue.run = [...(clean.queue.run ?? []), mark(r, 'S3')];
  clean.todo = [...clean.todo, mark({ at: at(5), text: f.todo[0].text }, 'S4'), mark({ at: at(2), text: f.todo[1].text }, 'S5')];
  clean.next = [...clean.next, mark({ at: at(1), text: f.next[0].text }, 'S6'), mark({ at: at(0.5), text: 'Check the staging deploy after the key rotation' }, 'S7')];
}
fs.writeFileSync(path.join(out, 'state.json'), JSON.stringify(clean) + '\n');
console.log(`snapshot of ${project} at ${clean.at}: ${n} images${samples ? ', with the sample items S1-S7' : ''}; written to ${out}`);
