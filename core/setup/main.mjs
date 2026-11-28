// `ringmaster setup` (T256): the full-screen terminal setup, from nothing to the board.
//   ringmaster setup --intro       the logo's launch alone, held until a key (the preview of the opening)
//   --no-anim                      no motion: the logo at rest at once (also RINGMASTER_REDUCED_MOTION=1)
//   ringmaster setup --doctor      check-only (T277): this machine, the versions, what's running, on one screen; a fix
//                                  only after a yes; exits 0 when all is ok or warn, 1 when anything fails
import { runIntro } from './intro.mjs';
import { fileURLToPath } from 'node:url';
import { checkMachine, doctor, firstProject, handOff, installRingmaster, pages, versionChecks } from './flow.mjs';
import { capabilities } from './term.mjs';
import { plainPages } from './plain.mjs';

const args = process.argv.slice(2);
const reduced = args.includes('--no-anim') || process.env.RINGMASTER_REDUCED_MOTION === '1';
const unknown = args.filter(a => !['--intro', '--no-anim', '--doctor'].includes(a));
if (unknown.length) {
  console.error(`ringmaster setup: unknown ${unknown.join(' ')} (usage: ringmaster setup [--intro] [--no-anim] [--doctor])`);
  process.exit(2);
}
if (args.includes('--intro')) {
  await runIntro({ reduced, wait: true });
  process.exit(0);
}
const checkOnly = args.includes('--doctor');
// the doctor opens on the logo at rest: it's a check, not a first meeting
const term = await runIntro({ reduced: reduced || checkOnly, keep: true });
// a small or colourless terminal (or a pipe): the same steps, as plain lines and prompts
const ui = term ? pages(term, { ...capabilities(), reduced }) : plainPages();
// q from the doctor: 1 when anything shown so far failed or waits on a fix
const failing = () => (ui.page.rows ?? []).some(r => r.state === 'fail' || r.state === 'need');
// `said` (the done page's closing lines, T283) is printed last, in both modes: after the full screen goes, or after
// the plain done page's prompt, so either way the setup ends on "Ringmaster is set up.", the undos and what's next
const quit = (code, said = []) => { ui.stop(); term?.restore(); for (const l of said) console.log(l); process.exit(code); };
ui.onQuit(() => quit(checkOnly && failing() ? 1 : 0));
if (term) process.stdout.on('resize', () => ui.redraw());
// a bug never leaves the terminal in the setup's screen: it's put back, then the error is said plainly
const crash = e => { try { ui.stop(); term?.restore(); } catch {} console.error(`ringmaster setup stopped on an error. Run it again to carry on; what's done stays done.\n${e?.stack ?? e}`); process.exit(70); };
process.on('uncaughtException', crash);
process.on('unhandledRejection', crash);
if (checkOnly) {
  const { gather, versionRows } = await import('../doctor.mjs');
  const { runningChecks } = await import('./running.mjs');
  const r = await doctor(ui, { versions: versionChecks(gather, versionRows), running: runningChecks() });
  // the plain doctor said each row as it went: its summary isn't said again
  quit(r.ok ? 0 : 1, term ? r.said : []);
}
const machine = await checkMachine(ui);
if (!machine.ok) quit(1);
const root = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
const installed = await installRingmaster(ui, { env: machine.env, root });
if (!installed.ok) quit(1);
const project = await firstProject(ui, { env: machine.env, root });
// plain: the done page shows its title and prompt; its words are said once, in the closing lines below
if (!term) ui.closing();
const done = await handOff(ui, { changes: [...machine.changes, ...installed.changes, ...project.changes], dir: project.dir, env: machine.env });
// the setup's screen goes; what it said at the end stays in the terminal, to read or copy
quit(0, done.said);
