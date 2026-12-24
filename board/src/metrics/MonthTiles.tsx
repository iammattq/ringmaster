import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button, SurfaceCard, Tag } from '@levain/ui-react';
import { Activity, ChevronLeft, ChevronRight, Layers, Coins, GitMerge, type LucideIcon } from 'lucide-react';
import type { LandedReply, MonthDay, MonthReply } from '../../../core/types';
import { familiesIn, hours, medianWords, money, pricedCost, tickDay, tok, type ReadoutPart } from './month-data';
import { minutes, rounds } from './landed-data';
import './month.css';

export function dailyMedian(values: (number | null)[]) {
  const sorted = values.filter(v => v !== null).sort((a, b) => a - b);
  const n = sorted.length;
  return n ? (sorted[Math.floor((n - 1) / 2)]! + sorted[Math.floor(n / 2)]!) / 2 : null;
}

export function comparison(value: number | null, median: number | null) {
  if (value === null || median === null) return null;
  if (median === 0) return value === 0 ? 'At median' : 'Above median';
  const delta = Math.round(100 * (value / median - 1));
  return delta ? (delta > 0 ? '+' : '−') + Math.abs(delta) + '%' : 'At median';
}

type Band = [name: string, value: number, color: string, text?: string];

function Mix({ items }: { items: Band[] }) {
  return <>
    <div className="mix" aria-hidden>
      {items.map(([name, n, color]) => <i key={name} style={{ flex: n, background: color }} />)}
    </div>
    <div className="key">
      {items.map(([name, n, color, text]) => <span key={name}>
        <i style={{ background: color }} />{name} <b>{text ?? n}</b>
      </span>)}
    </div>
  </>;
}

function Tile({ icon: Icon, label, value, unit, median, format, gap, children }: {
  icon: LucideIcon; label: string; value: number | null; unit: string; median: number | null;
  format: (n: number) => string; gap: ReactNode; children: ReactNode
}) {
  const chip = comparison(value, median);
  return <SurfaceCard preset="flat" shadowStyle="none" className="tile">
    <article>
      <div className="heading">
        <Icon size={17} aria-hidden />{label}
        {chip && <Tag variant={chip === 'At median' ? 'muted' : 'info'} size="sm">{chip}</Tag>}
      </div>
      <strong>{value === null ? '—' : format(value)}</strong>
      {value === null ? gap : <>
        <div>{unit}{median !== null && <> · median {format(median)}</>}</div>
        <div className="more">{children}</div>
      </>}
    </article>
  </SurfaceCard>;
}

export function MonthTiles({ data, sel, onPick, landed, parts, projects, projectColor, colorOf }: {
  data: MonthReply; sel: number; onPick: (i: number) => void; landed?: LandedReply | 'failed' | null; parts: ReadoutPart[];
  projects: string[]; projectColor: (i: number) => string; colorOf: (family: string) => string
}) {
  const panel = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useLayoutEffect(() => {
    const el = panel.current!;
    const check = () => setStuck(el.getBoundingClientRect().bottom <= parseFloat(getComputedStyle(row.current!).top) + 1);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    window.addEventListener('scroll', check);
    window.addEventListener('resize', check);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', check);
      window.removeEventListener('resize', check);
    };
  }, []);

  const { days, cardsSince } = data;
  const d = days[sel]!;
  const count = (day: MonthDay) => cardsSince && day.day >= cardsSince && day.cards
    ? Object.values(day.cards).reduce((a, b) => a + b, 0) : null;
  const total = count(d);
  const recorded = days.filter(day => day.recorded);
  const info = Object.fromEntries(parts.map(p => [p.key, p.text]));
  const range = tickDay(days[0]!.day) + ' – ' + tickDay(days.at(-1)!.day);
  const project = landed && landed !== 'failed' ? landed : null;
  const name = project && project.name.charAt(0).toUpperCase() + project.name.slice(1);
  const byDay = new Map(project?.days.map(day => [day.day, day]));
  const landing = byDay.get(d.day);
  const split = landing?.split;
  const models = familiesIn([d], 'tokens').map<Band>(f => [f, d.tokens[f]!, colorOf(f), tok(d.tokens[f]!)]);
  const cards = projects.map<Band>((p, i) => [p, d.cards?.[p] ?? 0, projectColor(i)]).filter(([, n]) => n > 0);

  return <>
    <div className="month-day" ref={panel}>
      <div className="date">
        <div className="day-step">
          <Button size="sm" variant="ghost" iconOnly Icon={ChevronLeft} aria-label="Previous day" disabled={sel === 0} onClick={() => onPick(sel - 1)} />
          <b>{info.day}</b>
          <Button size="sm" variant="ghost" iconOnly Icon={ChevronRight} aria-label="Next day" disabled={sel === days.length - 1} onClick={() => onPick(sel + 1)} />
        </div>
        <span>Daily medians · {range}</span>
      </div>
      <div className="model-chart">
        <div className="caption"><b>Tokens by model</b><span>{models.length ? 'Smallest bands shown at least 3 px wide' : info.none ?? info.tokens}</span></div>
        {!!models.length && <Mix items={models} />}
      </div>
      <div className="tiles">
        <Tile icon={Activity} label="Activity" value={d.recorded ? d.sessionHours : null} unit="session-h"
          median={dailyMedian(recorded.map(day => day.sessionHours))} format={hours} gap={info.none}>
          {d.peak} peak sessions
          {info.ctx && <p>{info.ctx}</p>}
        </Tile>
        <Tile icon={Layers} label="Output" value={total} unit={total === 1 ? "card completed" : "cards completed"} median={dailyMedian(days.map(count))}
          format={String} gap={<>Cards completed weren’t recorded then.{cardsSince && <> The first finish in <code>taken.json</code> is {tickDay(cardsSince)}.</>}</>}>
          {cards.length ? <>By project<Mix items={cards} /></> : 'No cards finished'}
        </Tile>
        <Tile icon={Coins} label="Spend" value={d.recorded ? pricedCost(d) : null} unit="priced cost"
          median={dailyMedian(recorded.map(pricedCost))} format={money} gap={info.none}>
          PM {money(d.pmCost)}
          {info.perHour && <p className={d.flagged ? 'month-flag' : ''}>{info.perHour}</p>}
          {info.unpriced && <p className="quiet">{info.unpriced}</p>}
        </Tile>
        <Tile icon={GitMerge} label="Landing" value={landing?.minutes ?? null} unit="done to main"
          median={dailyMedian(days.map(day => byDay.get(day.day)?.minutes ?? null))} format={minutes}
          gap={info.landed ?? 'Reading done to main…'}>
          {name} · {landing?.landed} landed{landing?.rounds != null && ' · ' + rounds(landing.rounds)}
          {split?.doneToGo != null && split.goToMain != null && <>
            <Mix items={[['Done to go', split.doneToGo, 'var(--m-accent)', minutes(split.doneToGo)],
              ['Go to main', split.goToMain, 'var(--m-sonnet)', minutes(split.goToMain)]]} />
            <p className="quiet">Separate stage medians</p>
          </>}
        </Tile>
      </div>
      <details>
        <summary>Day notes · card costs, coverage and timing</summary>
        <dl>
          <dt>Activity</dt><dd>{[info.none, info.ctx, info.noProject].filter(Boolean).join(' · ') || info.sessions}</dd>
          {(info.cardCosts || info.cardsUnknown) && <><dt>Member cost</dt><dd>{[info.cardCosts, info.cardsUnknown].filter(Boolean).join(' · ')}</dd></>}
          <dt>Pricing</dt><dd>{info.unpriced && info.unpriced + '. '}Hourly cost uses priced hours only{data.median !== null && ' (' + medianWords(data.median) + ')'}.</dd>
          {info.landed && <><dt>Landing</dt><dd>{info.landed}. {split?.doneToGo != null && 'The two segments compare separate stage medians. They needn’t add up to the median time to main.'}</dd></>}
          <dt>Comparison</dt><dd>Each chip compares the day with its daily median for {range}. If the window includes today, its figures are partial. Missing observations are left out.</dd>
        </dl>
      </details>
    </div>
    <div ref={row} className="month-strip">
      <button className="compact" data-stuck={stuck} onClick={() => panel.current?.scrollIntoView()}>
        <b>{tickDay(d.day)} ↑</b>
        <span>{d.recorded ? hours(d.sessionHours) : '—'} h</span>
        <span className="completed">{total ?? "—"} {total === 1 ? "card" : "cards"} completed</span>
        <span className={d.flagged ? 'month-flag' : ''}>{d.recorded ? money(pricedCost(d)) : '—'}{d.flagged ? ' !' : ''}</span>
        <span>{landing?.minutes == null ? 'Main —' : minutes(landing.minutes)}</span>
      </button>
    </div>
  </>;
}
