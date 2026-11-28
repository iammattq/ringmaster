// T283: in plain mode (NO_COLOR, a pipe, a small terminal) the setup ends as the full screen does: once the done page
// closes, "Ringmaster is set up.", each change with its undo and what it leaves, where the board is, and what's next,
// printed once, last. A run that stops early never says "set up". These run core/setup/main.mjs itself, as a child,
// with its steps stood in (a loader hook swaps main's ./flow.mjs and ./intro.mjs), so nothing on this machine changes.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const MAIN = fileURLToPath(new URL('../core/setup/main.mjs', import.meta.url));
const FLOW = pathToFileURL(fileURLToPath(new URL('../core/setup/flow.mjs', import.meta.url))).href;
let dir = '', home = '';

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'rm-plain-end-'));
  home = mkdtempSync(join(tmpdir(), 'rm-plain-home-'));
  // no intro screen: main falls back to the plain pages, as it does on a pipe
  writeFileSync(join(dir, 'intro.mjs'), 'export const runIntro = async () => null;\n');
  // the real pages, doctor and done page; the machine, install and project steps stood in, steered by STUB
  writeFileSync(join(dir, 'flow.mjs'), `
export { pages, versionChecks, handOff } from ${JSON.stringify(FLOW)};
const stub = process.env.STUB ?? '';
export async function doctor(ui) {
  ui.show({ step: 'doctor', title: 'this machine', rows: [{ label: 'git', state: 'ok', found: '2.54.1' }] });
  return { ok: true, said: ['All is well.'] };
}
export async function checkMachine(ui) {
  ui.show({ step: '1 of 4 · this machine', title: 'this machine', rows: [{ label: 'pnpm', state: 'ok', found: '10.4.0' }] });
  if (stub === 'machine fails') return { ok: false, changes: [] };
  return { ok: true, env: { RINGMASTER_NO_TIMER: '1' }, changes: [{ what: 'Installed pnpm', undo: 'corepack disable pnpm' }] };
}
export async function installRingmaster(ui) {
  ui.show({ step: '2 of 4 · ringmaster', title: 'ringmaster', body: [{ kind: 'ask', text: 'Install it?' }] });
  if (stub === 'no to install' && (await ui.key(['y', 'n'])) === 'n') return { ok: false, changes: [] };
  return { ok: true, changes: [{ what: 'Installed Ringmaster', undo: 'rm -r ~/.local/share/ringmaster', left: "this machine's settings in ~/.config/ringmaster/config.json" }] };
}
export async function firstProject() {
  if (stub === 'error') throw new Error('the project step broke');
  return { dir: process.env.HOME + '/Projects/g', changes: [] };
}
`);
  writeFileSync(join(dir, 'hooks.mjs'), `
const swap = { './flow.mjs': ${JSON.stringify(pathToFileURL(join(dir, 'flow.mjs')).href)}, './intro.mjs': ${JSON.stringify(pathToFileURL(join(dir, 'intro.mjs')).href)} };
export async function resolve(spec, ctx, next) {
  if (ctx.parentURL?.endsWith('/core/setup/main.mjs') && swap[spec]) return { url: swap[spec], shortCircuit: true };
  return next(spec, ctx);
}
`);
  writeFileSync(join(dir, 'register.mjs'), `import { register } from 'node:module';\nregister('./hooks.mjs', import.meta.url);\n`);
});

/** main.mjs, plain, with `input` on its stdin: its exit code and what it printed, as lines. */
const setup = (stub: string, input: string, args: string[] = []) => {
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'register.mjs')).href, MAIN, ...args], {
    input, encoding: 'utf8', timeout: 20000,
    env: { PATH: process.env.PATH, HOME: home, NO_COLOR: '1', RINGMASTER_REDUCED_MOTION: '1', STUB: stub },
  });
  return { code: r.status, out: r.stdout, err: r.stderr, lines: r.stdout.split('\n') };
};

const SAID = [
  'Ringmaster is set up.',
  '  ✓ Installed pnpm',
  '      undo: corepack disable pnpm',
  '  ✓ Installed Ringmaster',
  '      undo: rm -r ~/.local/share/ringmaster',
  "      leaves this machine's settings in ~/.config/ringmaster/config.json",
  '',
  'Start the board with `ringmaster board`, then open http://localhost:4777.',
  'Next, in your project:  cd ~/Projects/g && ringmaster pm',
];

describe('the plain setup, at its end', () => {
  it('says "Ringmaster is set up." and the closing lines once, last, after the done page', () => {
    const r = setup('', '\n'); // enter closes the done page
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    // the done page: its title and its prompt; the closing lines straight after, as after the full screen
    const end = r.lines.indexOf('done  (4 of 4 · done)');
    expect(end).toBeGreaterThan(-1);
    expect(r.lines.slice(end + 1)).toEqual(['        enter close: ' + SAID[0], ...SAID.slice(1), '']);
    // each closing line once in the whole run, in any indent (the page's own words aren't said twice)
    for (const l of SAID.filter(Boolean)) expect(r.lines.filter(x => x.includes(l.trim())), l).toHaveLength(1);
  });

  it('never says "set up" when a step fails', () => {
    const r = setup('machine fails', '');
    expect(r.code).toBe(1);
    expect(r.out).toContain('this machine');
    expect(r.out).not.toContain('set up');
  });

  it('never says "set up" after a no to a required step', () => {
    const r = setup('no to install', 'n\n');
    expect(r.code).toBe(1);
    expect(r.out).toContain('Install it? [y/N]');
    expect(r.out).not.toContain('set up');
  });

  it('never says "set up" when it stops on an error', () => {
    const r = setup('error', '');
    expect(r.code).toBe(70);
    expect(r.err).toContain('ringmaster setup stopped on an error');
    expect(r.out).not.toContain('set up');
  });

  it('leaves the plain doctor as it was: its rows, no summary after', () => {
    const r = setup('', '', ['--doctor']);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/ok    git +2\.54\.1/);
    expect(r.out).not.toContain('All is well.');
  });
});
