// levain's generated files, read at build time from the installed @levain/tokens: the commit site/package.json pins
// (the same one board/package.json pins; test/site-build.test.ts checks both). Nothing is copied into site/.
import fs from 'node:fs';
import path from 'node:path';

const pkg = path.join(process.cwd(), 'node_modules/@levain/tokens');

/** The themes' CSS, every theme light and dark, as levain generates it. */
export const themesCss = () => fs.readFileSync(path.join(pkg, 'generated/themes.css'), 'utf8');

/** The site's type preset: levain's Default, Inter for body and headings (the board's face), with the roomier leading a page wants. */
export const TYPE_PRESET = 'Default';

/** That preset's type variables (family, sizes, weights for each type style) as a :root block. Its `-md` sizes (the
 * display and headings at desktop) take over from 768px, Tailwind's md, as levain's Heading says they do: levain generates
 * them but nothing in its CSS applies them (a gap). */
export function typeCss(): string {
  const all = JSON.parse(fs.readFileSync(path.join(pkg, 'generated/typographyV2.json'), 'utf8')) as Record<string, { name: string; vars: Record<string, string> }>;
  const preset = Object.values(all).find(p => p.name === TYPE_PRESET);
  if (!preset) throw new Error(`levain has no type preset named ${TYPE_PRESET}`);
  const vars = Object.entries(preset.vars);
  const md = vars.filter(([k]) => k.endsWith('-size-md')).map(([k]) => `--${k.slice(0, -3)}:var(--${k});`).join('');
  return ':root{' + vars.map(([k, v]) => `--${k}:${v};`).join('') + '}' + (md ? `@media (min-width:48rem){:root{${md}}}` : '');
}
