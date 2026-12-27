// T808 round 2: the PM as a stop on the Flow map (the designer: "this PM circle was supposed to go on the flow canvas
// only.. and follow the same style as the subway stop graphics"). Drawn as a station is (Flow.tsx): the ground halo, the
// ring at the stations' radius and stroke in its tone's colour, the label and caption in the stations' type; off the
// line beside its start (layout.ts `pm`), so no rail runs through it. It pans and zooms with the map.
// Its tone is the PM's state as the stations' tones read: working good, waiting on the designer late, idle and not
// running idle (as the strip's glyph reads them, vitals.ts). While the PM works a ring pulses out from it (styles.css,
// .pm-pulse); still otherwise; Reduce Motion: no pulse.
// Clicking or tapping it, or Enter or Space on it, opens the PM's panel (ly1/PmPanel.tsx; the sheet on the phone);
// Escape on it closes the panel, and the panel hands focus back to it.
import type { RefObject } from 'react';
import type { PmVitals } from '../../../core/types';
import { PM_PANEL_ID, pmWorking } from '../ly1/PmPanel';
import { pmWord } from '../vitals';
import { useMap } from './Arrange';
import { layout } from './layout';
import { elapsed } from './model';

/** What the map needs of the PM (Board.tsx builds it): its vitals, whether its panel is open, and what opened it, for focus:
 *  the stop, or the button a project with no task has in the map's place (T1060, shape/Shape.tsx) */
export interface FlowPm { vitals: PmVitals | null; open: boolean; onToggle: () => void; onClose: () => void; stop: RefObject<SVGGElement | HTMLButtonElement | null> }

const TONE = { working: 'good', waiting: 'late', down: 'idle', idle: 'idle' } as const;
/** PmVitals' word for the state ("working", "waiting on you"), capitalised as a station's caption is */
const word = (pm: PmVitals, now: number) => pmWord(pm, now).replace(/^./, c => c.toUpperCase());

/** The stop's caption: the PM's state and how long it has been in it ("Working · 4m"), as a station's "In progress · 2h". */
export function pmCaption(pm: PmVitals | null, now = Date.now()) {
  if (!pm) return 'Not running';
  const time = elapsed((now - pm.since) / 60000);
  return time ? word(pm, now) + ' · ' + time : word(pm, now);
}

export function PmStop({ pm, phone, radius }: { pm: FlowPm; phone: boolean; radius: number }) {
  const [x, y, lx, ly, anchor] = layout(useMap(phone)).pm;
  const working = pmWorking(pm.vitals);
  const caption = pmCaption(pm.vitals);
  return <g ref={el => { pm.stop.current = el; }} className="stop pm-stop" data-pm-stop="" data-tone={pm.vitals ? TONE[pm.vitals.state] : 'idle'}
    data-working={working || undefined} role="button" tabIndex={0} aria-label={'PM, ' + caption}
    aria-expanded={pm.open} aria-controls={pm.open ? PM_PANEL_ID : undefined} onClick={pm.onToggle} onKeyDown={e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); pm.onToggle(); }
      // the map's Escape homes the camera; on the stop, with its panel open, it closes the panel instead
      else if (e.key === 'Escape' && pm.open) { e.preventDefault(); e.stopPropagation(); pm.onClose(); }
    }}>
    <circle cx={x} cy={y} r={radius + 8} fill="var(--ground)" />
    {working && <circle className="pm-pulse" cx={x} cy={y} r={radius} />}
    <circle className="ring" cx={x} cy={y} r={radius} />
    {phone && <text className="compact" textAnchor="middle" x={x} y={y + 29}>PM</text>}
    <g className="station-label" transform={`translate(${lx} ${ly})`} textAnchor={anchor}>
      <text>PM</text>
      <text className="caption" y={phone ? 18 : 24}>{caption}</text>
    </g>
  </g>;
}
