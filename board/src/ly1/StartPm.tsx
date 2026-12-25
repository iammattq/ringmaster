// Start the PM (T954; the study: T952's no-pm, start and starting screens): under the PM strip's head while no PM runs, in
// In progress and in the Flow map's PM panel alike. One press sends `pm-start`; the board opens a `ringmaster pm` window
// on the computer and its steps come back in the vitals (vitals.ts, startView), then the PM's own vitals take over.
// - A PM that has logged before: a line on what it is, and the button. One that never has: what the PM does and what
//   starting it means, as the study's start screen has it.
// - Starting: the window, then the PM in it. It claims no sign-in: nothing tells the board Claude is signed in.
// - Refused, or stopped: why, the command to run by hand (levain's CommandBlock), and the button again. No command while
//   a PM or its window is already there: a second one would be a second PM.
import { Button, CommandBlock } from '@levain/ui-react';
import { Coins, GitMerge, SquareTerminal, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { PmConfig, PmVitals } from '../../../core/types';
import { startKey, startShown, type StartPress } from '../vitals';
import { harnessTag } from './PmHarnessPicker';
import type { OnRestart } from './RestartPm';
import { StatusIcon } from './status';

/** The command that starts the PM by hand. */
export const PM_COMMAND = 'ringmaster pm';

const FIRST = (agent: string): { Icon: LucideIcon; title: string; what: string }[] => [
  { Icon: SquareTerminal, title: 'Runs on your computer', what: 'In a terminal window there, so it goes on when you close this' },
  { Icon: Coins, title: `Uses your ${agent} plan`, what: `It's a ${agent} agent. It uses your plan whenever it's working.` },
  { Icon: GitMerge, title: "Asks before it merges what you'd see", what: "Those wait for you on the board. Small fixes nobody would see merge once they're reviewed." },
];

export function StartPm({ pm, pmConfig, first, onStart }: {
  pm: PmVitals | null; pmConfig?: PmConfig; onStart: OnRestart
  /** the PM has never logged a line: the study's fuller words */
  first?: boolean
}) {
  const [now, setNow] = useState(() => Date.now());
  const [pressed, setPressed] = useState<StartPress | null>(null);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const view = startShown(pm, pressed, now), gone = !view;
  // a PM ran since the press: what came of the press is over
  useEffect(() => { if (gone) setPressed(null); }, [gone]);
  if (!view) return null;
  const agent = harnessTag(null, pmConfig);
  if (view.kind === 'starting') {
    const { opened } = view;
    return (
      <div className="pm-start" data-pm-start="starting" role="status">
        <p className="pm-start-title">Starting the PM</p>
        <p>This takes about a minute the first time. If its window asks you something, answer it there.</p>
        <ul className="pm-start-rows">
          <li><span className={opened ? 'pm-start-done' : undefined}><StatusIcon status={opened ? 'done' : 'active'} decorative /></span>{opened ? 'Opened a window on your computer' : 'Opening a window on your computer'}</li>
          <li data-next={!opened || undefined}><StatusIcon status={opened ? 'active' : 'todo'} decorative />{`Starting ${agent} in it`}</li>
        </ul>
      </div>
    );
  }
  const press = async () => {
    setPressed({ seen: startKey(pm), sent: Infinity, why: '' });
    const why = await onStart().catch(e => String(e));
    setPressed(p => p && { ...p, sent: why ? 0 : Date.now(), why });
  };
  const button = <Button size="sm" variant="primary" className="pm-start-press" onClick={() => void press()}>Start the PM</Button>;
  const why = view.kind === 'stopped' ? view.why : '', unheard = why.startsWith('Nothing heard');
  if (why) return (
    <div className="pm-start" data-pm-start="stopped">
      <div role="alert" className="pm-start-why">
        <p className="pm-start-title"><StatusIcon status="warning" decorative />{unheard ? 'The PM may not have started' : "The PM didn't start"}</p>
        <p>{/[.?!]$/.test(why) ? why : why + '.'}</p>
      </div>
      {!unheard && !/ already |^The window opened but/.test(why) && <CommandBlock commands={[PM_COMMAND]} />}
      {button}
    </div>
  );
  return (
    <div className="pm-start" data-pm-start="offer">
      <p className="pm-start-title">The PM isn't running</p>
      {first
        ? <>
            <p>The PM is your project manager, and who you talk to. It turns what you ask for into tasks, starts the work and brings you the decisions.</p>
            <ul className="pm-start-rows">
              {FIRST(agent).map(({ Icon, title, what }) => <li key={title}><Icon aria-hidden size={16} /><span>{title}<small>{what}</small></span></li>)}
            </ul>
          </>
        : <p>{`The PM (project manager) is a ${agent} agent on your computer. It uses your ${agent} plan while it works.`}</p>}
      {button}
    </div>
  );
}
