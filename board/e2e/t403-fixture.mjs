#!/usr/bin/env node
// T403: the Studies list a board shows, made by a tree's own core/previews.mjs from a made-up previews folder and three
// made-up projects (sample-app: the fixture board's project, sample-site, sample-game), so the before and after are
// each tree's real answer, not a hand-written list:
//   node e2e/t403-fixture.mjs <tree> <out.json> <before|after>
// before: <tree>'s studiesIndex as main's board calls it (every project's studies, none filtered).
// after:  <tree>'s backfill written, then studiesIndex for sample-app only (the board's project, T403).
// Writes { studies, studiesArchived: [] } to <out.json>; prints the names listed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [tree, outFile, tag] = process.argv.slice(2);
if (!tree || !outFile || !['before', 'after'].includes(tag)) { console.error('usage: t403-fixture.mjs <tree> <out.json> <before|after>'); process.exit(2); }
const home = fs.mkdtempSync(path.join(os.tmpdir(), 't403-fixture-'));
process.env.RINGMASTER_CONFIG = path.join(home, 'machine.json'); // never the PC's own machine file
fs.writeFileSync(process.env.RINGMASTER_CONFIG, '{}');
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, v); };
const prev = path.join(home, 'previews');
const day = (d, h = 12) => new Date(`2026-01-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00Z`);
const page = (name, title, at) => { const f = `${prev}/${name}/index.html`; put(f, `<title>${title}</title>`); fs.utimesSync(f, at, at); };
const proj = (name) => { const root = path.join(home, name); fs.mkdirSync(`${root}/private/tasks/reports`, { recursive: true }); return { name, root, data: `${root}/private`, tasks: `${root}/private/tasks` }; };
const app = proj('sample-app'), site = proj('sample-site'), game = proj('sample-game');

// recorded by publish (T399)
page('t52-columns', 'T52: three column layouts', day(20));
page('t61-ember', 'T61: ember, the first night', day(19));
page('t17-hero', 'T17: the hero, two ways', day(18));
put(`${prev}/.studies.json`, JSON.stringify({
  't52-columns': { project: 'sample-app', card: 'T52', note: 'B reads best on the phone', at: day(20).toISOString() },
  't61-ember': { project: 'sample-game', card: 'T61', note: 'The slow fade wins', at: day(19).toISOString() },
  't17-hero': { project: 'sample-site', card: 'T17', at: day(18).toISOString() },
}));
// published before publish recorded a project: the backfill matches each, or leaves it
page('t48-swipe-actions', 'Swipe actions on a card', day(16)); put(`${app.tasks}/T48-swipe-actions.md`, '# T48');
page('t40-fog', 'T40: fog over the far ore', day(15)); put(`${game.tasks}/T40-beacon-fog.md`, '# T40');
page('t33-load-review', 'Three days under load', day(14)); put(`${app.data}/decided.md`, 'look: /preview/t33-load-review/');
page('t29-pricing', 'T29: pricing page, three tiers', day(13)); put(`${site.tasks}/T29-pricing-tiers.md`, '# T29');
page('t21-mixer', 'Why is my mixer slow?', day(12)); put(`${game.tasks}/reports/T21.md`, 'Published as t21-mixer.');
page('sketches', 'Loose sketches', day(10)); // no project names it: on no board
// kept inside a project (T400)
put(`${app.root}/pages/onboarding-study/index.html`, '<title>Onboarding: four first runs</title>');
fs.utimesSync(`${app.root}/pages/onboarding-study/index.html`, day(17), day(17));
put(`${game.root}/pages/intro-study/index.html`, '<title>Intro study: three openings</title>');
fs.utimesSync(`${game.root}/pages/intro-study/index.html`, day(11), day(11));

const { studiesIndex, backfillProjects } = await import(pathToFileURL(path.join(tree, 'core/previews.mjs')).href);
const opts = { dir: prev, projects: [app, site, game], remoteHost: 'studio.example-tail.ts.net', port: 4790 };
let studies;
if (tag === 'before') studies = studiesIndex(opts);
else { backfillProjects({ dir: prev, projects: opts.projects, write: true }); studies = studiesIndex({ ...opts, project: 'sample-app' }); }
// paths on the PC's scratch folder stay out of the state
studies = studies.map(s => ({ ...s, path: `/home/designer/${path.relative(home, s.path)}`, ...(s.source ? { source: `/home/designer/${path.relative(home, s.source)}` } : {}) }));
fs.writeFileSync(outFile, JSON.stringify({ studies, studiesArchived: [] }, null, 1));
fs.rmSync(home, { recursive: true, force: true });
console.log(`${tag}: ${studies.map(s => s.name).join(', ')}`);
