// T471: the Month screen (Metrics' Month view): the trailing 30 local days from the daily rows (GET /api/month), five
// charts on one shared day axis (sessions, tokens by model, cost by model with the PM over it, median context per
// reply, cost per session-hour with its median and flagged days) and a sticky day readout that follows hover, a tap
// or the arrow keys across all of them. Hand-drawn SVG, as Metrics' Spark: no chart library. The spec is the reference:
// https://claude.ai/artifact/Fw7fYvszcFzDBgEv2dTaJQ
// T495 adds, on the same axis: cards finished per day by project, member cost per card (a dot per card, the window's
// median and p90), the day's cards in the readout, a picker for earlier calendar months, and what isn't there yet.
// T525 adds Done to main after Cards finished: the open project's median minutes from a card's done to main per day,
// with its baseline day dashed, and the day's minutes, rounds and cards landed in the readout (GET /api/landed).
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Select } from '@levain/ui-react';
import type { LandedReply, MonthDay, MonthReply } from '../../../core/types';
import { landedOf, monthOf, project } from '../api';
import { dayWords, minutes, waitingWords } from './landed-data';
import { faint, muted } from '../items';
import {
  cardMedianWords, costPoint, ctxWords, defaultDay, familiesIn, LAST_30, localDay, medianWords, monthChoices, niceTop, p90Words,
  PAD_L, PAD_R, readoutOf, tickDay, ticks, tok, xAxis, type XAxis,
} from './month-data';

/** Model colours (levain has no chart palette: the spec's, light and dark), and the screen's own series. */
const PALETTE = [
  '[--m-opus:#3b6fb6] [--m-fable:#8a55b8] [--m-sonnet:#2a9a8f] [--m-haiku:#c19a3a] [--m-codex:#5f7d4a] [--m-gemini:#d0703a] [--m-other:#8a8f98]',
  '[--m-accent:#2f6f8f] [--m-ink:#1a2028] [--m-sel:rgb(47_111_143/0.12)]',
  'dark:[--m-opus:#6f9fe0] dark:[--m-fable:#b78ae0] dark:[--m-sonnet:#5cc8bc] dark:[--m-haiku:#dfbd62] dark:[--m-codex:#97b87e] dark:[--m-gemini:#f0985f] dark:[--m-other:#a3a9b3]',
  'dark:[--m-accent:#7db7d5] dark:[--m-ink:#e3e8ee] dark:[--m-sel:rgb(125_183_213/0.16)]',
  // T495: projects (in the order of their cards in the window) and member cost per card
  '[--m-p0:#3b6fb6] [--m-p1:#c19a3a] [--m-p2:#2a9a8f] [--m-p3:#8a55b8] [--m-p4:#d0703a] [--m-p5:#5f7d4a] [--m-card:#2f7d55]',
  'dark:[--m-p0:#6f9fe0] dark:[--m-p1:#dfbd62] dark:[--m-p2:#5cc8bc] dark:[--m-p3:#b78ae0] dark:[--m-p4:#f0985f] dark:[--m-p5:#97b87e] dark:[--m-card:#7fd3a4]',
].join(' ');
const projectColor = (i: number) => (i < 6 ? `var(--m-p${i})` : 'var(--m-other)');
const colorOf = (family: string) => `var(--m-${family.toLowerCase()}, var(--m-other))`;
const FLAG = 'var(--color-error-fg, #b4462f)';
const H = 150, TOP = 8, BOTTOM = 22;

/** The Month view: asks for the 30 days ending today (or the month picked), then draws them. */
export function Month() {
  const end = localDay();
  const [choice, setChoice] = useState(LAST_30);
  const [data, setData] = useState<MonthReply | null>(null);
  // the earliest day file, from the first reply: the picker's months go back to it
  const [since, setSince] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  // T525: done to main for the same window; its chart says so when it couldn't be read, the rest draws regardless
  // asked again when the board switches project: Month stays mounted across the switch
  const [landed, setLanded] = useState<LandedReply | 'failed' | null>(null);
  const name = project();
  useEffect(() => {
    let live = true;
    setLanded(null);
    landedOf(end, choice === LAST_30 ? undefined : choice).then(d => { if (live) setLanded(d); }, () => { if (live) setLanded('failed'); });
    return () => { live = false; };
  }, [end, choice, name]);
  useEffect(() => {
    let live = true;
    setData(null); setError(null);
    monthOf(end, choice === LAST_30 ? undefined : choice).then(d => {
      if (!live) return;
      setData(d);
      setSince(s => (s === undefined ? d.since : s));
    }, (e: unknown) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [end, choice]);
  const picker = since !== undefined && (
    <MonthPicker since={since} today={end} value={choice} onChange={setChoice} />
  );
  let body: ReactNode;
  if (error) body = <p data-month="error" className={'type-body-sm ' + muted}>The month couldn’t be read ({error}). It’s asked again the next time Month opens.</p>;
  else if (!data) body = <p data-month="loading" className={'type-body-sm ' + faint}>Reading the month…</p>;
  else body = <MonthView key={choice} data={data} landed={landed} />;
  return <div className="space-y-sm">{picker}{body}</div>;
}

/** Which window Month shows: the trailing 30 days, or a calendar month back to the first day file (T495). */
export function MonthPicker({ since, today, value, onChange }: { since: string | null; today: string; value: string; onChange: (v: string) => void }) {
  return (
    <div data-month-picker className="flex items-center justify-end">
      <Select id="month-window" inline size="sm" aria-label="Which days" value={value} onChange={e => onChange(e.target.value)}
        options={monthChoices(since, today)} />
    </div>
  );
}

type Series = { key: string; label: string; color: string; get: (d: MonthDay) => number };

/** One chart: its head (title, legend), its plot on the shared axis, its note, and `after` (lines under the note). */
function Chart({ id, title, legend, note, after, x, days, sel, onPick, width, top, fmt, right, children }: {
  id: string; title: string; legend?: ReactNode; note?: string; after?: ReactNode; x: XAxis; days: MonthDay[]; sel: number; onPick: (i: number) => void
  width: number; top: number; fmt: (v: number) => string; right?: { top: number; fmt: (v: number) => string }; children: ReactNode
}) {
  const y = (v: number) => TOP + (H - TOP - BOTTOM) * (1 - v / top);
  return (
    <figure data-chart={id} className="min-w-0 space-y-3xs">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-md gap-y-3xs">
        <h4 className="type-label m-0">{title}</h4>
        {legend}
      </figcaption>
      <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} role="img" aria-label={`${title}, per day`} className="block overflow-visible">
        {[0, 0.5, 1].map(k => (
          <g key={k}>
            <line x1={PAD_L} x2={width - PAD_R} y1={y(top * k)} y2={y(top * k)} stroke="var(--color-border-subtle)" />
            <text x={PAD_L - 6} y={y(top * k) + 3} textAnchor="end" fontSize={10} fill="var(--color-text-muted)">{fmt(top * k)}</text>
            {right && <text x={width - PAD_R + 6} y={y(top * k) + 3} fontSize={10} fill="var(--color-text-muted)">{right.fmt(right.top * k)}</text>}
          </g>
        ))}
        {days.map((d, i) => (
          <rect key={d.day} data-col={d.day} x={x.col(i)} y={TOP} width={x.step} height={H - TOP - BOTTOM} fill={i === sel ? 'var(--m-sel)' : 'transparent'}
            onPointerEnter={e => { if (e.pointerType === 'mouse') onPick(i); }} onClick={() => onPick(i)} className="cursor-pointer" />
        ))}
        <g pointerEvents="none">
          {children}
          {ticks(days.length).map(i => (
            <text key={i} x={x.mid(i)} y={H - 6} textAnchor="middle" fontSize={10} fill="var(--color-text-muted)">{tickDay(days[i]!.day)}</text>
          ))}
        </g>
      </svg>
      {note && <p className={'type-caption m-0 ' + faint}>{note}</p>}
      {after}
    </figure>
  );
}

const Swatch = ({ color, round, hollow }: { color: string; round?: boolean; hollow?: boolean }) => (
  <span aria-hidden className={'inline-block size-[0.6rem] ' + (round ? 'rounded-full' : 'rounded-[2px]')}
    style={hollow ? { boxShadow: `inset 0 0 0 1.5px ${color}` } : { background: color }} />
);
// `dashed`: true for T471's dashed swatch, or a line's own strokeDasharray (with its opacity) so the swatch matches it
const Legend = ({ items }: { items: { label: string; color: string; round?: boolean; hollow?: boolean; line?: boolean; dashed?: boolean | string; opacity?: number }[] }) => (
  <p className={'type-caption m-0 flex flex-wrap gap-x-sm gap-y-3xs ' + muted}>
    {items.map(it => (
      <span key={it.label} className="inline-flex items-center gap-3xs">
        {typeof it.dashed === 'string'
          ? <svg aria-hidden data-dash={it.dashed} width={18} height={6} className="inline-block"><line x1={0} x2={18} y1={3} y2={3} stroke={it.color} strokeOpacity={it.opacity} strokeWidth={1.5} strokeDasharray={it.dashed} /></svg>
          : it.dashed ? <span aria-hidden className="inline-block w-4" style={{ borderTop: `1.5px dashed ${it.color}` }} />
          : it.line ? <span aria-hidden className="inline-block h-[2px] w-3" style={{ background: it.color }} /> : <Swatch color={it.color} round={it.round} hollow={it.hollow} />}
        {it.label}
      </span>
    ))}
  </p>
);

/** Stacked bars: each series on the one below, in order. */
function Stack({ days, x, series, y }: { days: MonthDay[]; x: XAxis; series: Series[]; y: (v: number) => number }) {
  return <>{days.map((d, i) => {
    let acc = 0;
    return series.map(s => {
      const v = s.get(d);
      if (!(v > 0)) return null;
      const y1 = y(acc + v), y0 = y(acc);
      acc += v;
      return <rect key={d.day + s.key} data-bar={d.day} x={x.bar(i)} y={y1} width={x.bw} height={Math.max(0.5, y0 - y1)} fill={s.color} />;
    });
  })}</>;
}

/** A line through the days that have a value; a day without one breaks it. */
function pathOf(days: MonthDay[], x: XAxis, get: (d: MonthDay) => number | null, y: (v: number) => number) {
  let p = '', on = false;
  days.forEach((d, i) => {
    const v = get(d);
    if (v === null) { on = false; return; }
    p += `${on ? 'L' : 'M'}${x.mid(i).toFixed(1)},${y(v).toFixed(1)}`;
    on = true;
  });
  return p;
}

const yOf = (top: number) => (v: number) => TOP + (H - TOP - BOTTOM) * (1 - Math.min(v, top) / top);

/** The Month view's charts and readout for a reply (`initial`: the day selected first, else the last with a file). */
export function MonthView({ data, initial, landed }: { data: MonthReply; initial?: string; landed?: LandedReply | 'failed' | null }) {
  const days = data.days;
  const [sel, setSel] = useState(() => { const i = initial ? days.findIndex(d => d.day === initial) : -1; return i >= 0 ? i : defaultDay(days); });
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(240, Math.floor(el.clientWidth)));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  if (!days.some(d => d.recorded)) {
    return (
      <div data-month="empty" className="space-y-xs">
        <p className="type-body-sm m-0">No daily rows yet.</p>
        <p className={'type-caption m-0 ' + muted}>The board keeps a row per session, day and model from its scans on; the charts fill in as days are recorded, the trailing 30 days at a time.</p>
      </div>
    );
  }
  const x = xAxis(width, days.length);
  const day = days[sel]!;
  const key = (e: KeyboardEvent) => {
    const to = e.key === 'ArrowLeft' ? sel - 1 : e.key === 'ArrowRight' ? sel + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? days.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    setSel(Math.max(0, Math.min(days.length - 1, to)));
  };
  const common = { x, days, sel, onPick: setSel, width };

  const hoursTop = niceTop(Math.max(...days.map(d => d.sessionHours)));
  const peakTop = niceTop(Math.max(...days.map(d => d.peak)));
  const tokenFams = familiesIn(days, 'tokens'), costFams = familiesIn(days, 'cost');
  const tokenTop = niceTop(Math.max(...days.map(d => Object.values(d.tokens).reduce((a, v) => a + v, 0))));
  const costTop = niceTop(Math.max(...days.map(d => Math.max(d.pmCost, Object.values(d.cost).reduce<number>((a, v) => a + (v ?? 0), 0)))));
  const ctxTop = niceTop(1.2 * Math.max(...days.map(d => d.ctxMedian?.[0] ?? 0)));
  const points = days.map(costPoint);
  // hollow (under 5 h) points count too, so none is pinned to the top line
  const perTop = niceTop(Math.max(...points.filter(p => p !== null).map(p => p!.value), data.median ? data.median * 1.6 : 0));
  const anyUnpriced = days.some(d => d.unpriced > 0);

  return (
    <div data-month={data.end} className={'space-y-md ' + PALETTE}>
      <p data-readout aria-live="polite"
        className="type-caption sm:type-body-sm sticky top-[calc(var(--rm-top,0px)+var(--rm-bar,0px))] z-10 m-0 flex flex-wrap items-baseline gap-x-sm gap-y-3xs sm:gap-x-md rounded-md bg-[var(--color-surface-card)] px-sm py-xs tabular-nums shadow-[inset_0_0_0_1px_var(--color-border-subtle)]">
        {withLandedPart(readoutOf(day, data), landed, day.day).map(p => (
          <span key={p.key} data-part={p.key} className={p.key === 'day' ? 'font-medium' : p.tone === 'flag' ? 'font-medium text-[var(--color-error-fg)]' : p.tone === 'muted' ? muted : undefined}>{p.text}</span>
        ))}
      </p>
      <div ref={box} tabIndex={0} role="group" aria-label="The month's charts: the arrow keys move the selected day" onKeyDown={key}
        className="space-y-xl rounded-md outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)]">
        <Chart id="sessions" title="Sessions" top={hoursTop} fmt={v => String(Math.round(v))} right={{ top: peakTop, fmt: v => String(Math.round(v)) }} {...common}
          legend={<Legend items={[{ label: 'Session-hours', color: 'var(--m-accent)' }, { label: 'Peak at once (right)', color: 'var(--m-ink)', round: true }]} />}
          note="Bars: session-hours, each session’s active 10-minute slots ÷ 6. Dots: most sessions replying in one 10-minute slot.">
          <Stack days={days} x={x} y={yOf(hoursTop)} series={[{ key: 'h', label: 'Session-hours', color: 'var(--m-accent)', get: d => d.sessionHours }]} />
          {days.map((d, i) => d.peak > 0 && (
            <circle key={d.day} data-peak={d.day} cx={x.mid(i)} cy={yOf(peakTop)(d.peak)} r={3} fill="var(--m-ink)" stroke="var(--color-surface-canvas)" strokeWidth={1} />
          ))}
        </Chart>
        <Chart id="tokens" title="Tokens by model" top={tokenTop} fmt={tok} {...common}
          legend={<Legend items={tokenFams.map(f => ({ label: f, color: colorOf(f) }))} />}
          note="Every token: input, output, cache writes and cache reads.">
          <Stack days={days} x={x} y={yOf(tokenTop)} series={tokenFams.map(f => ({ key: f, label: f, color: colorOf(f), get: d => d.tokens[f] ?? 0 }))} />
        </Chart>
        <Chart id="cost" title="Cost by model" top={costTop} fmt={v => '$' + Math.round(v)} {...common}
          legend={<Legend items={[...costFams.map(f => ({ label: f, color: colorOf(f) })), { label: 'PM', color: 'var(--m-ink)', line: true }]} />}
          note={`At API prices${anyUnpriced ? '; Codex and Gemini have no price yet, so they’re in tokens only' : ''}. The line is the PM’s share.`}>
          <Stack days={days} x={x} y={yOf(costTop)} series={costFams.map(f => ({ key: f, label: f, color: colorOf(f), get: d => d.cost[f] ?? 0 }))} />
          <path data-pm d={pathOf(days, x, d => (d.recorded ? d.pmCost : null), yOf(costTop))} fill="none" stroke="var(--color-surface-canvas)" strokeWidth={3.5} strokeLinejoin="round" />
          <path d={pathOf(days, x, d => (d.recorded ? d.pmCost : null), yOf(costTop))} fill="none" stroke="var(--m-ink)" strokeWidth={1.5} strokeLinejoin="round" />
        </Chart>
        <Chart id="context" title="Context per reply" top={ctxTop} fmt={v => (v > 0 ? ctxWords([v, null]).replace('+', '') : '0')} {...common}
          note="The median reply’s context size (input, cache reads and writes), by the bucket it falls in; the readout gives the bucket’s range.">
          <path data-step d={stepOf(days, x, yOf(ctxTop))} fill="none" stroke="var(--m-accent)" strokeWidth={2} />
        </Chart>
        <Chart id="per-hour" title="Cost per session-hour" top={perTop} fmt={v => '$' + Math.round(v)} {...common}
          legend={<Legend items={[{ label: 'Per session-hour', color: 'var(--m-accent)', round: true }, { label: `Under 5 h`, color: 'var(--m-accent)', round: true, hollow: true }, { label: 'Flagged', color: FLAG, round: true },
            ...(data.median !== null ? [{ label: medianWords(data.median), color: 'var(--color-text-muted)', dashed: true }] : [])]} />}
          note="Priced cost ÷ priced session-hours. Days under 5 session-hours are hollow and out of the median; a day above 1.5 times it is flagged.">
          <path d={pathOf(days, x, d => d.costPerHour, yOf(perTop))} fill="none" stroke="var(--m-accent)" strokeWidth={1.5} strokeLinejoin="round" />
          {data.median !== null &&
            <line data-median x1={PAD_L} x2={width - PAD_R} y1={yOf(perTop)(data.median)} y2={yOf(perTop)(data.median)} stroke="var(--color-text-muted)" strokeDasharray="3 3" />}
          {days.map((d, i) => {
            const p = points[i];
            if (!p) return null;
            const color = d.flagged ? FLAG : 'var(--m-accent)';
            return <circle key={d.day} data-point={d.day} data-flagged={d.flagged || undefined} data-hollow={p.hollow || undefined} cx={x.mid(i)} cy={yOf(perTop)(p.value)}
              r={d.flagged ? 4 : 3} fill={p.hollow ? 'var(--color-surface-canvas)' : color} stroke={color} strokeWidth={p.hollow ? 1.5 : 0} />;
          })}
        </Chart>
        {data.cards && <CardCharts data={data} common={common} landed={landed} />}
      </div>
      <p data-month-window className={'type-caption m-0 ' + faint}>
        {data.month ? monthName(data.month) : 'The trailing 30 days'}, {tickDay(days[0]!.day)} to {tickDay(days.at(-1)!.day)}, from this machine’s daily rows{data.since ? ` (kept since ${tickDay(data.since)})` : ''}. Hover, tap or use the arrow keys to pick a day.
      </p>
      <ul data-not-yet className={'type-caption m-0 list-none space-y-3xs p-0 pt-xs ' + faint}>
        {NOT_YET.map(t => <li key={t}>{t}</li>)}
      </ul>
    </div>
  );
}

const monthName = (m: string) => { const [y, n] = m.split('-').map(Number); return new Date(y!, n! - 1, 1, 12).toLocaleDateString('en-CA', { month: 'long', year: 'numeric' }); };

/** What Month doesn't show yet, and what each waits for (T495). */
export const NOT_YET = [
  'First pass by week: not yet. Send-backs are counted per release (Metrics’ Releases), not by week across projects.',
  'Share of the weekly limit: not yet. Limit readings began Dec 5; a week’s share needs a full week of them.',
  'Experiment readouts: not yet. They come with ringmaster experiment (T474).',
];

type Common = { x: XAxis; days: MonthDay[]; sel: number; onPick: (i: number) => void; width: number };

/** T495: cards finished per day, stacked by project, and member cost per card with the window's median and p90. */
function CardCharts({ data, common, landed }: { data: MonthReply; common: Common; landed?: LandedReply | 'failed' | null }) {
  const { days, x, width } = common;
  const cards = data.cards ?? [], cc = data.cardCost ?? { median: null, p90: null, priced: 0, unknown: 0 };
  const totals = new Map<string, number>();
  for (const d of days) for (const [p, n] of Object.entries(d.cards ?? {})) totals.set(p, (totals.get(p) ?? 0) + n);
  const projects = [...totals.keys()].sort((a, b) => totals.get(b)! - totals.get(a)! || a.localeCompare(b));
  // an even top, so the half line is a whole card too (niceTop's 5 would put it at 2.5)
  const countTop = 2 * Math.ceil(niceTop(Math.max(...days.map(d => Object.values(d.cards ?? {}).reduce((a, n) => a + n, 0)))) / 2);
  const index = new Map(days.map((d, i) => [d.day, i]));
  const priced = cards.filter(c => c.cost !== null && index.has(c.day));
  const costTop = niceTop(Math.max(0, ...priced.map(c => c.cost!), cc.p90 ?? 0));
  const yc = yOf(costTop);
  const since = data.cardsSince;
  const recordedFrom = since && since > days[0]!.day ? ` Cards are recorded from ${tickDay(since)}; days before say so.` : since === null ? ' No card has been recorded as finished yet.' : '';
  // a day's dots spread across its bar, centred on the day, so cards of the same cost stay apart
  const slot = new Map<string, number>(), perDay = new Map<string, number>();
  for (const c of priced) perDay.set(c.day, (perDay.get(c.day) ?? 0) + 1);
  const MEDIAN_DASH = '3 3', P90_DASH = '6 3', P90_OPACITY = 0.6;
  return <>
    <Chart id="cards" title="Cards finished" top={countTop} fmt={v => String(Math.round(v))} {...common}
      legend={<Legend items={projects.map((p, i) => ({ label: p, color: projectColor(i) }))} />}
      note={`Cards marked finished, by the local day they finished, every project on this machine; closed cards left out.${recordedFrom}`}>
      <Stack days={days} x={x} y={yOf(countTop)} series={projects.map((p, i) => ({ key: p, label: p, color: projectColor(i), get: d => d.cards?.[p] ?? 0 }))} />
    </Chart>
    {landed !== undefined && <DoneToMainChart landed={landed} common={common} />}
    <Chart id="card-cost" title="Member cost per card" top={costTop} fmt={v => '$' + Math.round(v)} {...common}
      legend={<Legend items={[{ label: 'A card', color: 'var(--m-card)', round: true },
        ...(cc.median !== null ? [{ label: cardMedianWords(cc.median), color: 'var(--color-text-muted)', dashed: MEDIAN_DASH }] : []),
        { label: p90Words(cc.p90), color: 'var(--m-ink)', dashed: P90_DASH, opacity: P90_OPACITY }]} />}
      note={`The card’s stats cost (members only, the PM left out), a dot on the day it finished.${cc.unknown ? ` ${cc.unknown === 1 ? '1 card' : `${cc.unknown} cards`} without a cost ${cc.unknown === 1 ? 'is' : 'are'} counted in Cards finished, not drawn, and out of the median and p90.` : ''}`}>
      {cc.median !== null &&
        <line data-card-median x1={PAD_L} x2={width - PAD_R} y1={yc(cc.median)} y2={yc(cc.median)} stroke="var(--color-text-muted)" strokeDasharray={MEDIAN_DASH} />}
      {cc.p90 !== null &&
        <line data-card-p90 x1={PAD_L} x2={width - PAD_R} y1={yc(cc.p90)} y2={yc(cc.p90)} stroke="var(--m-ink)" strokeOpacity={P90_OPACITY} strokeDasharray={P90_DASH} />}
      {priced.map(c => {
        const i = index.get(c.day)!, k = slot.get(c.day) ?? 0;
        slot.set(c.day, k + 1);
        const dx = ((k % 5) - (Math.min(5, perDay.get(c.day)!) - 1) / 2) * (x.bw / 5);
        return <circle key={c.project + '/' + c.id} data-card={c.id} data-day={c.day} data-project={c.project} cx={x.mid(i) + dx} cy={yc(c.cost!)} r={2.5}
          fill="var(--m-card)" fillOpacity={0.75} />;
      })}
    </Chart>
  </>;
}

/** The median context as steps: flat across each day's column, joined to the next day's. */
function stepOf(days: MonthDay[], x: XAxis, y: (v: number) => number) {
  let p = '', on = false;
  days.forEach((d, i) => {
    const v = d.ctxMedian?.[0];
    if (v === undefined) { on = false; return; }
    const l = x.col(i).toFixed(1), r = (x.col(i) + x.step).toFixed(1), yy = y(v).toFixed(1);
    p += `${on ? 'L' : 'M'}${l},${yy}L${r},${yy}`;
    on = true;
  });
  return p;
}


/** T525: the readout's done to main for `day` after its cards, named for its project, as the other parts aren't one
 *  project's ("Ringmaster: done to main 21 min · 2.5 rounds · 15 landed"). */
function withLandedPart(parts: ReturnType<typeof readoutOf>, landed: LandedReply | 'failed' | null | undefined, day: string) {
  if (!landed) return parts;
  const text = landed === 'failed' ? 'done to main couldn’t be read' : `${title(landed.name)}: ${dayWords(landed.days.find(d => d.day === day))}`;
  const part = { key: 'landed', text, tone: 'muted' as const };
  const at = parts.findIndex(p => p.key === 'cards');
  return at < 0 ? [...parts, part] : [...parts.slice(0, at + 1), part, ...parts.slice(at + 1)];
}

const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The scale's top in minutes: an even number of hours from an hour up (its half line a whole hour), else niceTop. */
export const minutesTop = (max: number) => (max > 60 ? 120 * Math.ceil(max / 120) : niceTop(Math.max(1, max)));
const axisMinutes = (v: number) => (v >= 60 ? `${Math.round(v / 60)}h` : `${Math.round(v)}m`);

/** T525: the open project's median minutes from done to main per day, the baseline day's dashed across. */
function DoneToMainChart({ landed, common }: { landed?: LandedReply | 'failed' | null; common: Common }) {
  const { days, x, width } = common;
  const by = new Map(landed && landed !== 'failed' ? landed.days.filter(d => d.recorded).map(d => [d.day, d]) : []);
  const base = landed && landed !== 'failed' && landed.baseline.recorded ? landed.baseline : null;
  const top = minutesTop(Math.max(0, ...[...by.values()].map(d => d.minutes ?? 0), base?.minutes ?? 0));
  const y = yOf(top);
  const get = (d: MonthDay) => by.get(d.day)?.minutes ?? null;
  const first = landed && landed !== 'failed' ? landed.days.find(d => d.recorded)?.day ?? (landed.since ? 'later' : null) : null;
  const note = landed === 'failed' ? 'Done to main couldn’t be read; it’s asked again the next time Month opens.'
    : !landed ? 'Reading done to main…'
    : `This project’s median minutes from each card’s first done to its merge on main, by the day it landed; a day with none breaks the line. Cards with no done time are left out and counted as skipped in the readout.${
      first === null ? ' No card has been launched yet.' : first === 'later' ? ' Not recorded in these days: a day counts from the first whole day after the first card launched.' : first > days[0]!.day ? ` Recorded from ${tickDay(first)}, the first whole day after the first card launched.` : ''} The readout splits it at your go (done to go, go to main) where the landing queue’s log has the card, with the day’s slowest tenth from 5 cards.`;
  // T550: waiting now goes on its own line under the note, not at the end of its paragraph
  return (
    <Chart id="landed" title="Done to main" top={top} fmt={axisMinutes} {...common}
      legend={<Legend items={[{ label: 'Median per day', color: 'var(--m-accent)', round: true },
        ...(base?.minutes != null ? [{ label: `Baseline ${tickDay(base.day)}: ${minutes(base.minutes)}`, color: 'var(--color-text-muted)', dashed: '3 3' }] : [])]} />}
      note={note} after={landed && landed !== 'failed' && <p data-landed-waiting className={'type-caption m-0 tabular-nums ' + muted}>{waitingWords(landed.waiting)}.</p>}>
      {base?.minutes != null &&
        <line data-landed-baseline x1={PAD_L} x2={width - PAD_R} y1={y(base.minutes)} y2={y(base.minutes)} stroke="var(--color-text-muted)" strokeDasharray="3 3" />}
      <path d={pathOf(days, x, get, y)} fill="none" stroke="var(--m-accent)" strokeWidth={1.5} strokeLinejoin="round" />
      {days.map((d, i) => { const v = get(d); return v !== null && <circle key={d.day} data-landed-point={d.day} cx={x.mid(i)} cy={y(v)} r={3} fill="var(--m-accent)" stroke="var(--color-surface-canvas)" strokeWidth={1} />; })}
    </Chart>
  );
}
