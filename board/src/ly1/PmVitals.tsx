// The PM's vitals (specs/BOARD.md, "PM vitals"; T31, D273, D274, D303): the state as its status glyph and word, a timer
// counting up from when that state began (this turn; how long idle, when idle), the context as a ring (context.tsx,
// levain's xs ProgressRing, T47, T55: filled against 350k, amber from 250k, red from 300k, T63; the number in its title
// and name), and the conversation's cost so far (none for an unpriced model). The timer ticks here, in the page, from
// the server's `since`.
//
// Where (T139, over D313): the head of the PM's strip at the top of In progress (PmLog.tsx), on desktop and the phone
// alike, no longer the header. The column has room for the whole line at both widths, so the header's icon form and its
// popover are gone. "PM", its glyph, word and timer are one button that opens the PM's dialog; the ring and cost follow.
// With no reading (no PM running) the head is "PM" alone, still opening the dialog.
//
// Restart PM (T50, RestartPm.tsx): at the head's right end, only while offered (red, turning) or while a restart runs or
// has just finished. While it shows, the line drops its cost (D-T50fit); the cost stays in the button's name. A stuck PM
// (T172) has Restart anyway there; between PMs (a forced restart's window opening) the line reads "not running".
//
// Watch (T346): after the vitals, when the PM runs in its tmux session (`ringmaster pm`, the board's `hidden`), as a
// hidden member's card has it (faces.tsx WatchButton): it opens WatchPanel on the PM's screen.
import { formatSpan } from '@levain/ui-react';
import { useEffect, useState } from 'react';
import type { Harnesses, PmConfig, PmVitals as Vitals } from '../../../core/types';
import { dollars, PM_STATE, restartView } from '../vitals';
import { contextOf, PmContextRing } from './context';
import { WatchButton } from './faces';
import { PmHarnessPicker, type OnSwitchPm } from './PmHarnessPicker';
import { RestartPm, type OnRestart, type Refused } from './RestartPm';
import { StatusIcon } from './status';

/** Re-renders every second, for the timer. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return now;
}

/** The whole reading as a sentence, for a title or a button's name. */
function sentence(pm: Vitals, time: string) {
  const { word } = PM_STATE[pm.state];
  return `The PM is ${word}, for ${time}` + (pm.tokens ? `; its context is ${contextOf(pm.tokens)} tokens` : '') + (pm.cost != null ? `; this conversation has cost about ${dollars(pm.cost)}` : '');
}

/** The strip's head: "PM" and its vitals, the button opening the PM's dialog; Restart PM at the right end when it shows. */
export function PmHead({ pm, pmConfig, harnesses, onOpen, onRestart, onForce, onWatch, onSwitchHarness }: {
  pm: Vitals | null; pmConfig?: PmConfig; harnesses?: Harnesses; onOpen: () => void; onRestart?: OnRestart; onForce?: OnRestart; onWatch?: () => void; onSwitchHarness?: OnSwitchPm
}) {
  const now = useNow();
  const [refused, onRefused] = useState<Refused>(null);
  const dot = <span aria-hidden className="text-[var(--color-text-faint)]">·</span>;
  if (!pm) {
    return (
      <div className="pm-head" data-pm-head>
        <button type="button" className="pm-open" onClick={onOpen} aria-haspopup="dialog" aria-label="The PM">
          <StatusIcon status="idle" decorative /><span className="pm-name">PM</span>
        </button>
        {onSwitchHarness && <PmHarnessPicker pm={null} pmConfig={pmConfig} harnesses={harnesses} onSwitch={onSwitchHarness} />}
        {onWatch && <WatchButton who="the PM" onWatch={onWatch} />}
      </div>
    );
  }
  const { status, word } = PM_STATE[pm.state];
  const time = formatSpan((now - pm.since) / 1000);
  const restartShows = restartView(pm, now) !== null || (!!refused && now - refused.at < 2 * 60_000);
  return (
    <div className="pm-head" data-pm-head>
      <span data-pm-vitals={pm.state} className="pm-vitals">
        <button type="button" className="pm-open" onClick={onOpen} aria-haspopup="dialog" aria-label={sentence(pm, time)} title={sentence(pm, time)}>
          <StatusIcon status={status} decorative />
          <span className="pm-name">PM</span>
          <span className="pm-word">{word}</span>
          <span data-pm-timer className="tabular-nums">{time}</span>
        </button>
        {pm.tokens ? <>{dot}<PmContextRing n={pm.tokens} /></> : null}
        {pm.cost != null && !restartShows ? <>{dot}<span data-pm-cost className="tabular-nums">{dollars(pm.cost)}</span></> : null}
      </span>
      {onSwitchHarness && <PmHarnessPicker pm={pm} pmConfig={pmConfig} harnesses={harnesses} onSwitch={onSwitchHarness} />}
      {onWatch && <WatchButton who="the PM" onWatch={onWatch} />}
      <span className="pm-head-end"><RestartPm pm={pm} now={now} short onRestart={onRestart} onForce={onForce} refused={refused} onRefused={onRefused} /></span>
    </div>
  );
}
