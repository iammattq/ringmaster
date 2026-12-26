// The PM's strip at the top of In progress (T137, D-T137zone): PM admin told apart from the members' work. A recessed
// well (L-T137b): a hairline and a ground one step below the column's, never a raised card. Its head is "PM" with its state's glyph and its vitals
// (PmVitals.tsx, PmHead: they left the header, T139), the head opening the PM's dialog; under it the PM's last 5 status
// lines (core/pm-log.mjs), the newest at the top (T840, over L-T137b's newest last), each with an icon for the kind of action and its age on the right. The kinds
// are the commands' own, or read from the words of the PM's `ringmaster status`: the PM writes nothing new for them.
// Icon motion is CSS alone (board.css): a line's icon eases in as it mounts, and the newest line's icon loops quietly in
// its kind's way; the older lines stay still. An empty log shows the PM's current `now` alone (a plain dot), or nothing when there is none.
// The landing queue's line (T517, core/landing-line.mjs: a round running, or one that ended in the last two hours) is
// pinned under them as its own kind, CI queue, outside the 5 and with no age (its words carry the minutes): LandingLine,
// its own component so the new shape's In review can show it (T540).
import { ProgressBar, RelativeTime } from '@levain/ui-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Dot, Eye, GitMerge, Hourglass, ListOrdered, Play, Reply, Tag, Undo2, type LucideIcon } from 'lucide-react';
import type { BoardState, Harnesses, PmConfig, PmLogKind, PmLogLine, PmVitals } from '../../../core/types';
import type { OnSwitchPm } from './PmHarnessPicker';
import { PmHead } from './PmVitals';
import type { OnRestart } from './RestartPm';
import { StartPm } from './StartPm';

/** Each kind's icon (lucide, as the board's other icons) and its word, the icon's name. */
export const PM_KINDS: Record<PmLogKind, { Icon: LucideIcon; word: string }> = {
  reviewing: { Icon: Eye, word: 'Reviewing' },
  back: { Icon: Undo2, word: 'Sent back' },
  merged: { Icon: GitMerge, word: 'Merged' },
  waiting: { Icon: Hourglass, word: 'Waiting on the designer' },
  started: { Icon: Play, word: 'Started' },
  released: { Icon: Tag, word: 'Released' },
  answered: { Icon: Reply, word: 'Answered' },
  other: { Icon: Dot, word: 'Status' },
};

/** The landing queue's kind (T517): not the PM's, so not in the log's kinds. */
export const CI_QUEUE = { Icon: ListOrdered, word: 'CI queue' };

/** The lines the strip shows: the log's newest `max` (5 in In progress, 20 in the PM's panel), newest first as the log
 * keeps them (T840), else the PM's `now` alone, else none. */
export function pmLines(log: PmLogLine[] | undefined, now?: string, since?: string, max = 5): PmLogLine[] {
  if (log?.length) return log.slice(0, max);
  return now ? [{ at: since ?? '', text: now, kind: 'other' }] : [];
}

export function PmStrip({ project, log, all, workers, now, since, landing, pm, pmConfig, harnesses, onOpen, onRestart, onForce, onStart, onWatch, onSwitchHarness }: {
  /** the project's name: what a press of Start the PM said on one never shows on another (T954) */
  project?: string;
  /** the log's newest 20 rather than its newest 5 (the PM's panel, T808: it has the room; T840) */
  all?: boolean;
  /** the worker settings' row, between the head and the lines (the PM's panel, T856) */
  workers?: ReactNode;
  log?: PmLogLine[]; now?: string; since?: string; landing?: string; pm: PmVitals | null; pmConfig?: PmConfig; harnesses?: Harnesses; onOpen: () => void; onRestart?: OnRestart; onForce?: OnRestart; onStart?: OnRestart; onWatch?: () => void; onSwitchHarness?: OnSwitchPm
}) {
  const lines = pmLines(log, now, since, all ? 20 : 5);
  return (
    <section className="pm-log" aria-label="PM statuses" data-pm-log>
      <PmHead pm={pm} pmConfig={pmConfig} harnesses={harnesses} onOpen={onOpen} onRestart={onRestart} onForce={onForce} onWatch={onWatch} onSwitchHarness={onSwitchHarness} />
      {onStart && <StartPm key={project} pm={pm} pmConfig={pmConfig} first={!log?.length} onStart={onStart} />}
      {workers}
      {lines.length > 0 && (
        <ol className="pm-lines">
          {lines.map(l => {
            const { Icon, word } = PM_KINDS[l.kind] ?? PM_KINDS.other;
            return (
              <li key={l.at + l.text} data-kind={l.kind}>
                <span className="pm-kind" role="img" aria-label={word} title={word}><Icon aria-hidden size={14} /></span>
                <LineText text={l.text} />
                {l.at && <span className="pm-age"><RelativeTime at={l.at} /></span>}
              </li>
            );
          })}
        </ol>
      )}
      <LandingLine landing={landing} />
    </section>
  );
}

/**
 * A PM line's words (T564). Where its box takes two lines (the kanban's strip, the phone: kanban.css, board.css), a line
 * too long for them ends on its last whole word that fits, then an ellipsis, never part of a word or an id
 * ("designer L…"); the whole line is its tooltip. A hidden copy of the box, as wide, finds that word; again when the box's
 * width changes. A one-line box (nothing clamps it) keeps the CSS's own ellipsis.
 */
function LineText({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(text);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setShown(wholeWords(el, text));
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => { if (el.clientWidth !== width) { width = el.clientWidth; fit(); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);
  return <span ref={ref} className="pm-text" title={text}>{shown}</span>;
}

/** The most whole words of `text` (and an ellipsis) that fit `el`'s box, tried in a hidden copy of it; the whole text
 *  when it fits, or when not even its first word does (the CSS cuts that). */
export function wholeWords(el: HTMLElement, text: string): string {
  const width = el.clientWidth;
  if (!width || !el.parentElement) return text;
  const probe = el.cloneNode(false) as HTMLElement;
  probe.removeAttribute('title');
  probe.setAttribute('aria-hidden', 'true');
  Object.assign(probe.style, { position: 'absolute', visibility: 'hidden', pointerEvents: 'none', left: '0', top: '0', width: `${width}px`, flex: 'none' });
  el.parentElement.appendChild(probe);
  const fits = (t: string) => { probe.textContent = t; return probe.scrollHeight <= probe.clientHeight + 1; };
  try {
    if (fits(text)) return text;
    const words = text.split(' ');
    const cut = (n: number) => words.slice(0, n).join(' ').replace(/[\s,;:·—–-]+$/u, '') + '…';
    let lo = 0, hi = words.length - 1;
    while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (fits(cut(mid))) lo = mid; else hi = mid - 1; }
    return lo ? cut(lo) : text;
  } finally {
    probe.remove();
  }
}

/**
 * The landing queue's line (T517, core/landing-line.mjs: a round running, or one that ended in the last two hours): its
 * own kind, CI queue, with no age (its words carry the minutes). Under the PM's lines on today's board; on the new
 * shape's kanban it is In review's first line (T540, Q8), in the same look. Nothing when there is none.
 */
export function LandingLine({ landing, progress }: { landing?: string; progress?: BoardState["landingProgress"] }) {
  if (!landing) return null;
  return (
    <ol className="pm-lines" data-landing>
      <li data-kind="ci-queue">
        <span className="pm-kind" role="img" aria-label={CI_QUEUE.word} title={CI_QUEUE.word}><CI_QUEUE.Icon aria-hidden size={14} /></span>
        {progress ? <LandingTimer round={progress} title={landing} /> : <span className="pm-text" title={landing}>{landing}</span>}
      </li>
    </ol>
  );
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

function LandingTimer({ round, title }: { round: NonNullable<BoardState['landingProgress']>; title: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const elapsed = (at: string) => Math.max(0, Math.floor((now - Date.parse(at)) / 1000));
  const seconds = elapsed(round.stepAt);
  const usual = Math.round(round.stepAbout ?? 0);
  const later = round.step !== 'whole suite';
  const estimate = seconds > usual ? `${clock(seconds - usual)} over the usual ${clock(usual)}` : `about ${clock(usual)}`;
  return (
    <div className="landing-timer" title={title}>
      <span>
        Landing: {round.cards.join(', ')}{round.cards.length > 1 ? <> tested together<br /></> : ' · '}
        <strong>{clock(elapsed(round.at))}</strong>
        {later && <><br />{round.step}: {clock(seconds)}</>}
        {usual > 0 && (seconds > usual
          ? <><br />{estimate}</>
          : `${later ? ' of ' : ' · '}${estimate}`)}
      </span>
      {usual > 0 && <ProgressBar size="xs" label={round.step} value={Math.min(97, 100 * seconds / usual)}
        aria-valuetext={`${clock(seconds)} elapsed, ${estimate}`} />}
    </div>
  );
}
