// The Metrics view (T182, the T177 plan's "The screen (M6)"): the latest release's eight tiles (the suite's T340's, cards per
// day, PM turns and tokens T461's), and the replay test's line (T461), each tile with its change
// since the release before and its sparkline across releases; the latest release's breakages by area, each opening
// its card; the ledger split as two small bars. Read only from the snapshots on the state (model.ts); a field the
// snapshot left partial reads "not recorded yet", never a guess. Above them (T541, Q13: the Releases page's three
// numbers, moved here when that page went): how many releases and how often, the decisions since the last one against
// the PM's rec, and PRs opened and merged. Under the tiles (T607): from ask to main and its parts, and the cards that
// came from reviews. T608: the five key figures set apart at the top, each change marked better, worse or flat.
import { SegmentedControl, StatusCardDialog } from '@levain/ui-react';
import { ArrowDown, ArrowRight, ArrowUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { BoardState, Completed, DoneLine, LandedReply, MetricsSnapshot, PrCounts } from '../../../core/types';
import { landedOf, project } from '../api';
import { CardStats } from '../DoneLine';
import { decisionsLine } from '../decisionText';
import { checksWords } from '../pr';
import { DialogBody } from '../dialog';
import { faint, muted } from '../items';
import { StatusLabel } from '../ly1/status';
import { day } from '../time';
import { releaseWords, waitingWords } from './landed-data';
import { Month } from './Month';
import { areasOf, askLine, changeWords, followUpLine, KEY, ledgerOf, NOT_RECORDED, replayLine, SMALL, sparkline, tilesOf, waitsLine, withLanded, type Area, type LedgerBar, type Mark, type Point, type Tile } from './model';
import { closes } from '../windows';

/** The sparkline's box, in px: fixed, so its dots stay round (a stretched viewBox would draw ovals). */
const W = 120, H = 28;

function Spark({ points, label, say = String }: { points: Point[]; label: string; say?: (n: number) => string }) {
  const { dots, segments } = sparkline(points, W, H);
  const last = dots.at(-1);
  const said = points.map(p => `${p.version} ${p.value === null ? 'unknown' : say(p.value)}`).join(', ');
  return (
    <svg data-spark={dots.length ? '' : 'empty'} width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label} across releases: ${said}`} className="block overflow-visible">
      {segments.map((s, i) => (
        <line key={i} data-dashed={s.dashed || undefined} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke="var(--color-text-muted)" strokeWidth={1.25}
          strokeDasharray={s.dashed ? '2 2.5' : undefined} strokeLinecap="round" opacity={s.dashed ? 0.7 : 1} />
      ))}
      {dots.map(d => (
        <circle key={d.version} data-hollow={d.hollow || undefined} cx={d.x} cy={d.y} r={d === last ? 2.75 : 2.25}
          fill={d.hollow ? 'var(--color-surface-canvas)' : d === last ? 'var(--color-text-link)' : 'var(--color-text-muted)'}
          stroke={d === last ? 'var(--color-text-link)' : 'var(--color-text-muted)'} strokeWidth={d.hollow ? 1.25 : 0}>
          <title>{`${d.version}: ${say(d.value)}${d.hollow ? ` (under ${SMALL} cards)` : ''}`}</title>
        </circle>
      ))}
    </svg>
  );
}

/** A mark's look in levain's tokens (T608): the arrow in the status colour, the words in its text colour, the mark's word
 *  in a tinted pill. The arrow follows the value (up, down, level when flat), the word says whether that's good, so
 *  colour is never the only signal. Levain's -fg colours sit close to muted text, so the pill carries the tone. */
const MARK: Record<Mark, { arrow: string; text: string; pill: string }> = {
  better: { arrow: 'text-[var(--color-success)]', text: 'text-[var(--color-success-fg)]', pill: 'bg-[var(--color-success-bg)] text-[var(--color-success-fg)]' },
  worse: { arrow: 'text-[var(--color-error)]', text: 'text-[var(--color-error-fg)]', pill: 'bg-[var(--color-error-bg)] text-[var(--color-error-fg)]' },
  flat: { arrow: faint, text: muted, pill: 'bg-[var(--color-surface-subtle)] ' + muted },
};

/** A tile's change line: its words, and (T608) with a mark the arrow and the mark's word before them. */
function ChangeLine({ t }: { t: Tile }) {
  if (t.value === null) return <p data-change className={'type-caption tabular-nums ' + faint}>{'\u00a0'}</p>;
  const words = changeWords(t.change, t.format);
  if (!t.mark || 'none' in t.change) return <p data-change className={'type-caption tabular-nums ' + faint}>{words}</p>;
  const m = MARK[t.mark], Arrow = t.mark === 'flat' ? ArrowRight : t.change.by > 0 ? ArrowUp : ArrowDown;
  return (
    <p data-change data-mark={t.mark} className={'type-caption m-0 tabular-nums ' + m.text}>
      {/* the arrow and the word lead, kept together, so every mark sits on the change line's first line on the phone;
          the words after it wrap if they must */}
      <span data-mark-word className="mr-3xs inline-flex items-center gap-3xs whitespace-nowrap align-[1px]">
        <Arrow size={12} strokeWidth={2.5} aria-hidden className={m.arrow} />
        <span className={'rounded-sm px-3xs font-medium ' + m.pill}>{t.mark}</span>
      </span>
      {words}
    </p>
  );
}

/** `empty`: what a tile without a value says in its place (done to main's while it's read, T525). */
function TileView({ t, lead = false, empty = NOT_RECORDED }: { t: Tile; lead?: boolean; empty?: string }) {
  return (
    <div data-tile={t.key} className={'min-w-0 space-y-3xs' + (lead ? ' col-span-2 sm:col-span-1' : '')}>
      <p className="type-heading-4 tabular-nums">{t.value === null ? <span className={'type-caption ' + faint}>{empty}</span> : t.format(t.value)}</p>
      <p className={'type-caption ' + muted}>{t.label}</p>
      {/* no value: "not recorded yet" said once, in its place; the change line stays, empty, so the sparklines line up */}
      <ChangeLine t={t} />
      <div className="pt-2xs"><Spark points={t.points} label={t.label} say={t.say} /></div>
    </div>
  );
}

/** A section's head: the small label over a hairline. */
const Head = ({ title, aside }: { title: string; aside?: string }) => (
  <h3 className="type-label flex flex-wrap items-baseline gap-x-2xs border-b border-[var(--color-border-subtle)] pb-3xs">
    <span>{title}</span>{aside && <span className={'type-caption tabular-nums ' + faint}>{aside}</span>}
  </h3>
);

const n = (v: number | null, word: string) => (v === null ? `${word}s ${NOT_RECORDED}` : `${v} ${word}${v === 1 ? '' : 's'}`);
const AREA: Record<string, string> = { harness: 'Harness', board: 'Board', project: 'Project' };

function Breakages({ areas, onOpen, has }: { areas: Area[]; onOpen: (code: string) => void; has: (code: string) => boolean }) {
  return (
    <div className={'grid gap-md ' + (areas.length > 2 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
      {areas.map(a => (
        <div key={a.area} data-area={a.area} className="min-w-0 space-y-2xs">
          <p className="type-body-sm m-0 flex flex-wrap items-baseline gap-x-2xs">
            <span className="font-medium">{AREA[a.area] ?? a.area}</span>
            <span className={'type-caption tabular-nums ' + muted}>{n(a.repairs, 'repair')} · {n(a.incidents, 'incident')}</span>
          </p>
          {a.items.length ? (
            <ul className="type-body-sm m-0 list-none space-y-3xs p-0">
              {a.items.map(it => (
                <li key={it.text}>
                  {it.code && has(it.code)
                    ? <button type="button" data-breakage={it.code} onClick={() => onOpen(it.code!)} className="text-left text-[var(--color-text-link)] underline-offset-2 hover:underline">{it.text}</button>
                    : <span data-breakage-plain>{it.text}</span>}
                </li>
              ))}
            </ul>
          ) : <p className={'type-caption m-0 ' + faint}>None</p>}
        </div>
      ))}
    </div>
  );
}

/** The ledger's three parts: with the PM's rec, against it, the designer's own words; told apart by tone and by words. */
const PARTS = [
  { key: 'with', word: 'with', color: 'var(--color-text-link)' },
  { key: 'against', word: 'against', color: 'var(--rm-amber)' },
  { key: 'own', word: 'own', color: 'var(--color-text-faint, var(--color-text-muted))' },
] as const;

function Ledger({ bars }: { bars: LedgerBar[] }) {
  return (
    <div className="grid gap-md sm:grid-cols-2">
      {bars.map(b => (
        <div key={b.label} data-ledger={b.label.toLowerCase()} className="min-w-0 space-y-2xs">
          <p className="type-body-sm m-0 flex flex-wrap items-baseline justify-between gap-x-sm">
            <span className="font-medium">{b.label}</span>
            <span className={'type-caption tabular-nums ' + muted}>
              {b.split ? PARTS.map(p => `${b.split![p.key]} ${p.word}`).join(' · ') : '—'}
            </span>
          </p>
          <div aria-hidden className="flex h-2 w-full gap-px overflow-hidden rounded-full bg-[var(--color-border-subtle)]">
            {b.split && b.total > 0 && PARTS.filter(p => b.split![p.key] > 0).map(p => (
              <span key={p.key} data-part={p.key} style={{ flexGrow: b.split![p.key], background: p.color }} className="h-full basis-0" />
            ))}
          </div>
        </div>
      ))}
      <p className={'type-caption m-0 flex flex-wrap gap-x-sm sm:col-span-2 ' + faint}>
        {PARTS.map(p => <span key={p.key} className="inline-flex items-center gap-3xs"><span aria-hidden className="inline-block size-2 rounded-full" style={{ background: p.color }} />{p.word === 'own' ? 'your own words' : p.word + ' the PM’s rec'}</span>)}
      </p>
    </div>
  );
}

/** One of Shipping's numbers: as a tile's value and label, without a change line or a sparkline (no history behind it). */
const Figure = ({ k, value, label }: { k: string; value: string | number; label: string }) => (
  <div data-figure={k} className="min-w-0 space-y-3xs">
    <p className="type-heading-4 tabular-nums">{value}</p>
    <p className={'type-caption ' + muted}>{label}</p>
  </div>
);

/** Shipping (T541, Q13): the releases so far and the days between them, what's done and not released yet, and the
 *  designer's decisions since the last release against the PM's rec. Pull requests follow it. */
export function Shipping({ data }: { data: Completed }) {
  const s = data.stats, last = data.releases[0], c = data.unreleasedDecisions;
  return (
    <section className="space-y-sm" data-shipping="">
      <Head title="Shipping" aside={last ? [last.tag, last.date && day(last.date)].filter(Boolean).join(' · ') : undefined} />
      <div className="grid grid-cols-2 gap-x-sm gap-y-md sm:grid-cols-3">
        <Figure k="releases" value={s.releases} label="releases so far" />
        <Figure k="gap" value={s.averageGapDays === null ? '–' : s.averageGapDays.toFixed(1) + ' d'} label="between releases, on average" />
        <Figure k="unreleased" value={s.unreleased} label="done, not released yet" />
      </div>
      {c && <p data-decisions-line="" className={'type-body-sm m-0 tabular-nums ' + muted}>{last ? `Since ${last.tag}: ` : ''}{decisionsLine(c)}</p>}
    </section>
  );
}

const count = (v: number, word: string) => `${v} ${word}${v === 1 ? '' : 's'}`;

/** Pull requests (T541, Q13; the Releases page's table before): one figure per period, as the tiles draw theirs (PRs
 *  merged, then opened and releases on the tile's change line), then the latest PRs as Breakages lists its cards. */
export function PullRequests({ prs }: { prs: PrCounts }) {
  return (
    <section className="space-y-sm" data-pr-counts="">
      <Head title="Pull requests" />
      <div className="grid grid-cols-2 gap-x-sm gap-y-md sm:grid-cols-3">
        {prs.counts.map(c => (
          <div key={c.label} data-pr-period={c.label} className="min-w-0 space-y-3xs">
            <p className="type-heading-4 tabular-nums">{c.merged}</p>
            <p className={'type-caption ' + muted}>merged {c.label.toLowerCase()}</p>
            <p data-pr-also="" className={'type-caption tabular-nums ' + faint}>{c.opened} opened · {count(c.releases, 'release')}</p>
          </div>
        ))}
      </div>
      {prs.recent.length > 0 && (
        <ul className="type-body-sm m-0 list-none space-y-3xs p-0" aria-label="The latest pull requests">
          {prs.recent.map(p => (
            <li key={p.branch} className="flex min-w-0 items-baseline gap-xs">
              <a href={p.url} target="_blank" rel="noreferrer" className="shrink-0 tabular-nums text-[var(--color-text-link)] underline-offset-2 hover:underline">#{p.number}</a>
              <span className="min-w-0 flex-1 truncate">{p.title ?? p.branch}</span>
              <span className={'type-caption shrink-0 ' + (p.state === 'open' && p.checks === 'fail' ? 'text-[var(--rm-amber)]!' : faint)}>{checksWords(p)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type View = 'releases' | 'month';
/** `?metrics=month` opens Month (T471). */
const viewOf = (): View => (typeof location !== 'undefined' && new URLSearchParams(location.search).get('metrics') === 'month' ? 'month' : 'releases');

/** Metrics: Releases (each release's snapshot) or Month (the trailing 30 days from the daily rows, T471). */
export function Metrics({ list, completed, evals }: { list: MetricsSnapshot[]; completed: Completed; evals?: BoardState['evals'] }) {
  const [view, setView] = useState<View>(viewOf);
  return (
    <div className="space-y-md">
      <SegmentedControl id="metrics-view" aria-label="Metrics" size="sm" value={view} onChange={v => setView(v as View)}
        options={[{ label: 'Releases', value: 'releases' }, { label: 'Month', value: 'month' }]} />
      {view === 'month' ? <Month /> : <div className="space-y-lg"><Shipping data={completed} />{completed.prs && <PullRequests prs={completed.prs} />}<ReleaseMetrics list={list} lines={completed.lines} evals={evals} /></div>}
    </div>
  );
}

function ReleaseMetrics({ list, lines, evals }: { list: MetricsSnapshot[]; lines: DoneLine[]; evals?: BoardState['evals'] }) {
  const latest = list.at(-1);
  const [open, setOpen] = useState<string | null>(null);
  // the dialog keeps the last card it showed while it closes
  const [shown, setShown] = useState<string | null>(null);
  // a breakage's card: its done line, the one in this release first (a code can be reused in an old line)
  const lineOf = (code: string | null) => (code ? lines.find(l => l.id === code && l.release === latest?.version) ?? lines.find(l => l.id === code) : undefined);
  const line = lineOf(shown);
  const replay = replayLine(evals);
  // T525: done to main per release, read live for the project open (not in the snapshots)
  const [landed, setLanded] = useState<LandedReply | 'reading' | 'failed'>('reading');
  const name = project();
  useEffect(() => {
    let live = true;
    setLanded('reading');
    landedOf().then(d => { if (live) setLanded(d); }, () => { if (live) setLanded('failed'); });
    return () => { live = false; };
  }, [name]);
  const landedEmpty = landed === 'reading' ? 'reading…' : landed === 'failed' ? 'couldn’t be read' : undefined;
  const tiles = tilesOf(withLanded(list, typeof landed === 'object' ? landed.releases : undefined));
  const key = KEY.map(k => tiles.find(t => t.key === k)!), rest = tiles.filter(t => !KEY.includes(t.key));
  if (!latest) return <p className={'type-body-sm ' + muted}>No release has metrics yet. Each release writes them when it's tagged.</p>;
  return (
    <div className="space-y-lg" data-metrics={latest.version}>
      <section className="space-y-sm">
        <Head title={`Latest release, ${latest.version}`} aside={[latest.to && day(latest.to), latest.cards.merged !== null && latest.cards.merged < SMALL ? `under ${SMALL} cards` : ''].filter(Boolean).join(' · ')} />
        {/* T608: the five key figures in a panel of their own, ask to main leading (a row of its own on the phone),
            with what details them under it: done to main's split and cards waiting (T525, T533), ask to main's parts and
            the cards from reviews (T607); the supporting figures below */}
        <div data-key-figures className="space-y-sm rounded-md bg-[var(--color-surface-card)] p-sm shadow-[inset_0_0_0_1px_var(--color-border-default)]">
          <p className="type-label m-0 pb-2xs">Key figures</p>
          <div className="grid grid-cols-2 gap-x-sm gap-y-md sm:grid-cols-3">
            {key.map((t, i) => <TileView key={t.key} t={t} lead={i === 0} empty={t.key === 'doneToMain' ? landedEmpty : undefined} />)}
          </div>
          <div className="space-y-3xs">
            {typeof landed === 'object' && <>
              <p data-landed-split className={'type-body-sm m-0 tabular-nums ' + muted}>Done to main in {latest.version}: {releaseWords(landed.releases.find(r => r.version === latest.version))}</p>
              <p data-landed-waiting className={'type-body-sm m-0 tabular-nums ' + muted}>{waitingWords(landed.waiting)}</p>
            </>}
            <p data-ask-line className={'type-body-sm m-0 tabular-nums ' + muted}>{askLine(latest)}</p>
            <p data-follow-ups className={'type-body-sm m-0 tabular-nums ' + muted}>{followUpLine(latest)}</p>
          </div>
        </div>
        {/* inset by the key panel's padding, so the two grids' columns line up */}
        <div data-supporting className="space-y-sm px-sm pt-xs">
          <p className={'type-label m-0 pb-2xs ' + muted}>Supporting figures</p>
          <div className="grid grid-cols-2 gap-x-sm gap-y-md sm:grid-cols-3">
            {rest.map(t => <TileView key={t.key} t={t} />)}
          </div>
        </div>
        <p className={'type-caption m-0 ' + faint}>
          Trends across {list.length} releases, {list[0]!.version} to {latest.version}. A dashed line crosses releases the data couldn’t fill; a hollow point is a release under {SMALL} cards.
        </p>
        {replay && <p data-replay className={'type-body-sm m-0 tabular-nums ' + muted}>{replay}</p>}
      </section>
      <section className="space-y-sm">
        <Head title="Breakages" aside={latest.version} />
        <Breakages areas={areasOf(latest)} has={c => !!lineOf(c)} onOpen={c => { setOpen(c); setShown(c); }} />
      </section>
      <section className="space-y-sm">
        <Head title="Your answers against the PM’s rec" aside={latest.version} />
        <Ledger bars={ledgerOf(latest)} />
        <p data-waits className={'type-body-sm m-0 tabular-nums ' + muted}>{waitsLine(latest)}</p>
      </section>
      {line && (
        <StatusCardDialog id={'metrics-' + shown} open={open === shown} onClose={closes('metric', () => setOpen(null))} number={[...new Set([line.id, line.stats?.id].filter(Boolean))].join(' · ')}
          kind={{ label: <StatusLabel status="done" /> }} title={line.text}>
          <DialogBody>
            {/* the card's time, active time, cost and release: no tokens on this screen (the plan keeps raw tokens off it) */}
            <div className="type-body-sm space-y-sm">
              {line.stats && <CardStats s={line.stats} />}
              <p className={'m-0 ' + muted}>{line.release ? `Released in ${line.release}.` : 'Not released yet.'}</p>
            </div>
          </DialogBody>
        </StatusCardDialog>
      )}
    </div>
  );
}
