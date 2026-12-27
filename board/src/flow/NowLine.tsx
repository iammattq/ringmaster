import { useEffect, useState, type KeyboardEvent } from 'react';
import type { BoardState } from '../../../core/types';
import { nowWords } from '../../../core/board/now-line.mjs';
import type { NowLine as Line, StateWithNow } from '../../../core/board/now-line';
import { useShapeContext } from '../ly1/shape/context';
import './now-line.css';

/** The time, looked at twice a minute: a time in the sentence passes, and the data gets old, with no new state coming. */
function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  return now;
}

/** What For you holds, counted as its bar counts it (Board.tsx `work`), and its one item's title. A warning's names workers and jobs: none. */
function useForYou(state: BoardState) {
  const { m } = useShapeContext(), alarms = state.watch?.runs ?? [], [slot] = m.slots, [answer] = m.answered;
  return {
    count: alarms.length + m.slots.length + m.answered.length,
    title: alarms[0] ? undefined : slot ? (slot.kind === 'pair' ? slot.look.title : slot.title) : answer?.text,
    // neither a thing to run nor an answer to read is a question
    tell: !slot || slot.kind === 'run',
    names: Object.keys(state.watch?.people ?? {}),
  };
}

/** Opens For you: its bar's own press. */
function openForYou() {
  const bar = document.querySelector<HTMLElement>('.fy-bar');
  if (bar?.getAttribute('aria-expanded') === 'false') bar.click();
}

/** One plain sentence over the map: what is happening now, and whether anything needs the designer (D-plainstatus). The
 *  words are core/board/now-line.mjs's. A screen reader hears it when it changes, as its text is only then written again. */
export function NowLine({ state, phone }: { state: BoardState; phone: boolean }) {
  const line = (state as StateWithNow).nowLine;
  return line ? <Sentence state={state} line={line} phone={phone} /> : null; // none: an older server's state
}

function Sentence({ state, line, phone }: { state: BoardState; line: Line; phone: boolean }) {
  const now = useNow(), needsYou = useForYou(state), { count } = needsYou;
  const { happening, needs } = nowWords(line, needsYou, Math.max(now, Date.parse(state.at ?? '') || 0));
  const keys = (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openForYou(); } };
  return <p className="now-line" data-phone={phone || undefined} role="status" aria-atomic="true">
    {happening}{' '}
    {/* not a <button>: one is never broken over two lines, and would take a third on the phone */}
    {count ? <span className="now-needs" role="button" tabIndex={0} aria-haspopup="dialog" onClick={openForYou} onKeyDown={keys}>{needs}</span> : needs}
  </p>;
}
