// The app's icons are the board's own: lucide's (from the board's installed package), the status glyphs and the wordmark,
// written as template images into the asset catalogue, and the icon on the Home Screen: the board's mark. `node ios/tools/icons.mjs` from the repo's root; run it after a change here.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '../..'), cat = root + '/ios/Ringmaster/Icons.xcassets';
const lucide = createRequire(root + '/board/package.json').resolve('lucide-react').replace(/dist\/.*/, 'dist/esm/icons/');
const LUCIDE = ['menu', 'x', 'inbox', 'chevron-down', 'chevron-right', 'plus', 'arrow-up', 'check', 'package', 'book-open', 'chart-column', 'settings', 'search', 'scan-qr-code', 'copy', 'eye', 'play', 'file', 'chevron-left', 'external-link', 'list'];
const ink = 'fill="none" stroke="#000" stroke-linecap="round" stroke-linejoin="round"';
const tag = ([el, { key, ...a }]) => `<${el} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`;
/** 1.5 px at the size each is drawn: a 16-unit box at 20 px (the logo) and at 14 (the glyphs). */
const ring = (dash, off, r, w) => `<circle cx="8" cy="8" r="${r}" stroke-width="${w}" stroke-dasharray="${dash.map(n => n * 2 * Math.PI * r / 100).join(' ')}" stroke-dashoffset="${off * 2 * Math.PI * r / 100}"/>`;
const arcs = [23.333, 10, 23.333, 10, 23.333, 10], dot = '<circle cx="8" cy="8" r="2" fill="#000" stroke="none"/>', at14 = 1.5 * 16 / 14;
const OWN = {
  logo: ring(arcs, 20, 6.5, 1.2),
  'st-idle': ring(arcs, 20, 6, at14),
  'st-todo': ring([7, 9.667], 3.5, 6, at14),
  'st-stack': `<circle cx="8" cy="8" r="6" stroke-width="${at14}"/>` + dot,
  'st-blocked': `<circle cx="8" cy="8" r="6" stroke-width="${at14}"/><path d="M5.25 8H10.75" stroke-width="${at14}"/>`,
  'st-done': `<circle cx="8" cy="8" r="6" stroke-width="${at14}"/><path d="M5.4 8.2 7.2 10 10.6 6.2" stroke-width="${at14}"/>`,
};
const put = (name, svg) => {
  const dir = `${cat}/${name}.imageset`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/${name}.svg`, svg);
  fs.writeFileSync(`${dir}/Contents.json`, JSON.stringify({ images: [{ filename: name + '.svg', idiom: 'universal' }], info: { author: 'xcode', version: 1 }, properties: { 'preserves-vector-representation': true, 'template-rendering-intent': 'template' } }, null, 2));
};
fs.rmSync(cat, { recursive: true, force: true });
fs.mkdirSync(cat, { recursive: true });
fs.writeFileSync(cat + '/Contents.json', JSON.stringify({ info: { author: 'xcode', version: 1 } }));
for (const n of LUCIDE) {
  const { __iconNode } = await import(pathToFileURL(lucide + n + '.js').href);
  put(n, `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" ${ink} stroke-width="2">${__iconNode.map(tag).join('')}</svg>`);
}
for (const [n, body] of Object.entries(OWN)) put(n, `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" ${ink}>${body}</svg>`);
// The selected tab's icon is the same drawing, solid (`-solid`), and the lines inside it (`-cut`), which TabBar.swift draws
// over it in the pill's own colour: Apple's SVG reader isn't promised to take a mask.
const node = async n => (await import(pathToFileURL(lucide + n + '.js').href)).__iconNode;
const pick = async (n, i) => tag((await node(n))[i]);
const s24 = (paint, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" ${paint}>${body}</svg>`;
const solid = 'fill="#000" stroke="#000" stroke-width="2"', line = 'fill="none" stroke="#000" stroke-width="1.75"';
put('package-solid', s24(solid, await pick('package', 0)));
put('package-cut', s24(line, await pick('package', 1) + await pick('package', 2) + await pick('package', 3)));
put('book-open-solid', s24(solid, await pick('book-open', 1)));
put('book-open-cut', s24(line, await pick('book-open', 0)));
put('settings-solid', s24(solid, await pick('settings', 0)));
put('settings-cut', s24('fill="#000" stroke="none"', '<circle cx="12" cy="12" r="3.25"/>'));
put('chart-column-solid', s24('fill="none" stroke="#000" stroke-width="2.5"', await pick('chart-column', 0)
  + `<g stroke-width="3.75">${await pick('chart-column', 1) + await pick('chart-column', 2)}<path d="M8 17v-2"/></g>`));
const word = fs.readFileSync(root + '/board/src/ly1/Wordmark.tsx', 'utf8').match(/^const D = '([^']+)'/m)[1];
put('wordmark', `<svg xmlns="http://www.w3.org/2000/svg" width="634.6" height="174.7" viewBox="4.4 4.3 634.6 174.7"><path fill="#000" fill-rule="evenodd" d="${word}"/></svg>`);
// The app's own icon, drawn as board/icons.mjs draws the board's: one opaque picture, whose corners iOS rounds.
const app = cat + '/AppIcon.appiconset', mark = execFileSync('rsvg-convert', ['-w', '1024', '-h', '1024', root + '/board/icon/ringmaster.svg'], { maxBuffer: 1 << 26 });
fs.mkdirSync(app);
execFileSync('magick', ['png:-', '-background', '#0e0d09', '-alpha', 'remove', '-alpha', 'off', '-strip', `PNG24:${app}/ringmaster.png`], { input: mark });
fs.writeFileSync(app + '/Contents.json', JSON.stringify({ images: [{ filename: 'ringmaster.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }], info: { author: 'xcode', version: 1 } }, null, 2));
console.log(fs.readdirSync(cat).filter(f => f.endsWith('.imageset')).length, 'icons and the app\'s own');
