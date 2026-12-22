import { useEffect, useState, useSyncExternalStore } from 'react';
import { Button } from '@levain/ui-react';
import type { BoardState } from '../../../core/types';
import { LaneChip, Train, Transfers } from './Trains';
import { DEMO } from '../api';
import { SignalLine, historySignals } from './Signal';
import { useCamera } from './camera';
import { codeOf, compareTen, elapsed, stations, versionsOf, type Card, type Feed, type Tag } from './model';
import { DeployActions, GREEN } from '../Release';
import { releaseLine } from '../release-lists';
import { pillOf } from '../ly1/shape/Kanban';
import { useShapeContext } from '../ly1/shape/context';
import { day } from '../time';
import { bend, branch, chipSpots, lane, layout, maxLanes, morePlace, nodeWidth, rounded } from './layout';
import { Notes } from './Notes';
import { Peek, useChipOpen } from './Peek';
import { PmStop, type FlowPm } from './PmStop';
import './flow.css';

const motionQuery = '(prefers-reduced-motion: reduce)';
function observeMotion(update: () => void) {
  const media = matchMedia(motionQuery);
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
}

function useFeed(state: BoardState, visible: boolean) {
  const [feed, setFeed] = useState<Feed>();
  const [offline, setOffline] = useState(false);
  const project = state.project.name;
  const ids = new Set([
    ...state.next.map(t => t.id), ...state.progress.started.map(t => t.id),
    ...Object.values(state.progress.members).flat(), ...(state.inReview?.map(t => t.id) ?? []),
    ...(state.doneGroups?.flatMap(g => g.cards.map(t => t.id)) ?? []),
    ...(state.landingProgress?.cards ?? []),
  ]);
  const params = new URLSearchParams({ project });
  const stages = [];
  for (const id of ids) if (id) {
    params.append('id',id);
    const s = state.progress.stages[id];
    stages.push(s?.stage,s?.since);
  }
  const signature = stages.join(',');
  const query = params.toString();
  useEffect(() => {
    if (!visible || DEMO) return;
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      try {
        const response = await fetch('/api/flow?' + query, { signal: controller.signal });
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!data.cards) throw Error();
        if (controller.signal.aborted) return;
        setFeed(data);
        setOffline(false);
      } catch {
        if (!controller.signal.aborted) setOffline(true);
      }
      if (!controller.signal.aborted) timer = window.setTimeout(refresh, 30000);
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [query, visible, signature, state.landing]);
  return { feed, offline };
}

const words = (n: number) => n + (n === 1 ? ' card' : ' cards');

export function Flow({ state, phone, visible, pm }: { state: BoardState; phone: boolean; visible: boolean; pm?: FlowPm }) {
  const { feed, offline } = useFeed(state, visible);
  const instant = useSyncExternalStore(observeMotion, () => matchMedia(motionQuery).matches) || !visible;
  const [compare, setCompare] = useState(false);
  const live = stations(state, feed);
  const stops = compare ? compareTen(live) : live;
  const { width, height, tracks, stops: positions } = layout(phone);
  const builds = stops[1].cards;
  // T815: Review, PR checks and Landing CI fan out as Building does, a lane per card
  const lanes = stops.map((s, i) => i >= 2 && i <= 4 ? s.cards.slice(0, maxLanes(phone)) : []);
  const returns = builds.filter(c => c.history?.backs.length);
  const dense = builds.length > 6;
  const { svg, focus, settled, zoom, select, home } = useCamera(phone, instant, dense);
  const selected = stops[focus.station];
  const radius = phone ? 15 : 21;
  const slow = stops.filter(s => s.tone === 'late').length;
  const peek = settled && focus.level > 0 && !compare;
  const chip = useChipOpen();
  const { m, open } = useShapeContext();
  const v = versionsOf(state);
  const row = (c: Card, key: string = c.id) => <Peek key={key} id={c.id} on={peek} placement={phone ? 'bottom' : 'left'}><article tabIndex={0} data-row={c.id}>
    {(!c.plain || c.member || elapsed(c.age)) && <small>{!c.plain && <b>{c.id}</b>} {c.member} {elapsed(c.age)}</small>}
    {c.title.length > 160 ? <details className="full-title"><summary>{c.title.slice(0,150)}…</summary>{c.title}</details> : <p>{c.title}</p>}
    {c.wait && <small>{c.wait}</small>}
    {c.context && <SignalLine {...c.context} />}
    {c.history && !!(c.history.queue.length || c.history.backs.length || c.history.rounds.length) && <details>
      <summary>History · {c.history.backs.length} {c.history.backs.length === 1 ? 'return' : 'returns'}</summary>
      {historySignals(c.history).map((signal,j) => <SignalLine key={j} {...signal} />)}
    </details>}
  </article></Peek>;
  const rowsOf = (version: string | null) => selected.rows.filter(c => (c.version ?? null) === version).map((c,j) => row(c, c.id + ' ' + j));
  // T800: a tag's head, its summary line as its heading (never a card), its count without that line, its deploy
  const tagHead = (t: Tag, pill: string) => <>
    <div className="flow-version-head"><h3>{t.tag}</h3><span className="flow-pill">{pill}</span></div>
    {t.heading && <p className="flow-version-heading">{t.heading}</p>}
    <small data-release-count>{words(t.lines.length)}</small>
    <DeployActions version={t.tag} deploy={v.deploy} onDeploy={m.deployGo} />
  </>;
  // T824: a planned version's head; the next one's has the kanban's own Release…: the release dialog, its ReleaseActions
  const planHead = (g: NonNullable<typeof v.next>, next = false) => {
    const pv = state.releases?.versions.find(x => x.version === g.version);
    const releasing = !!(pv?.go ?? (next ? state.releases?.cut?.go : undefined));
    return <>
      <div className="flow-version-head"><h3>{g.version}</h3><span className="flow-pill" data-release-pill>{pillOf(pv, releasing).label}</span>
        {next && <Button size="sm" variant="primary" className={GREEN} data-release-open disabled={releasing || !m.cut}
          onClick={() => open({ kind: 'release', id: g.version! })}>Release…</Button>}</div>
      <small data-release-count>{words(g.count)}</small>
    </>;
  };
  return <main data-phone={phone || undefined} className="rm-flow fab-room" hidden={!visible} aria-label="Flow">
    <div className="flow-status flow-bar">
      <strong>Flow</strong>
      <span style={{ color: 'var(--late)' }}>{slow} {slow === 1 ? 'bottleneck' : 'bottlenecks'}</span>
      {!phone && <span>Trains · estimated</span>}
      <button className="flow-scale" aria-pressed={compare} onClick={() => setCompare(!compare)}>{compare ? 'Example · 10 members' : 'Compare 10 members'}</button>
      <div className="flow-camera">
        <button aria-label="Zoom out" disabled={!focus.level} onClick={() => zoom(-1)}>−</button>
        <button aria-label="Home" title="Reset map" onClick={home}>{['Overview','Items','Details'][focus.level]}</button>
        <button aria-label="Zoom in" disabled={focus.level === 2} onClick={() => zoom(1)}>+</button>
      </div>
      {offline && <span role="status">History unavailable</span>}
    </div>
    <div className="flow-map" data-dense={dense || undefined} data-level={focus.level}>
      <svg ref={svg} tabIndex={0} onKeyDown={e => {
        if (e.key === '+' || e.key === '=') zoom(1);
        else if (e.key === '-') zoom(-1);
        else if (e.key === 'Home' || e.key === 'Escape') home();
        else return;
        e.preventDefault();
      }} viewBox={`0 0 ${width} ${height}`} aria-label="Work from Queued to Prod">
        <g>
          {tracks.map((points,i) => points && !lanes[i].length && <path key={i} className="rail" d={rounded(points, bend(phone))}
            strokeDasharray={i === 7 ? '1 17' : undefined} data-tone={stops[i === 7 ? 8 : i === 2 ? 3 : i].tone} />)}
          {lanes.map((cards,i) => cards.map((card,j) => <path key={'lane-'+card.id} className="rail lane" data-lane={i}
            data-dense={cards.length > 6 || undefined} data-tone={stops[i].tone} d={lane(phone,i,j,cards.length).d} />))}
          {!builds.length && <path className="rail" data-tone="idle" d={branch(phone,0,1).d} />}
          {builds.map((card,index) => <path key={'rail-'+card.id} className="rail branch" data-tone="good" d={branch(phone,index,builds.length).d} />)}
          {builds.map((card,index) => <Train key={card.id} card={card} phone={phone} index={index}
            count={builds.length} instant={instant} ready={!!feed || offline || DEMO} peek={peek && !compare} />)}
          <Transfers stops={live} phone={phone} instant={instant || compare} />
          {stops.map(({ name, cards, tone, caption, count }, i) => {
            const [x,y,lx,ly,anchor] = positions[i];
            const chips = i >= 1 && i <= 4 ? [] : cards.filter(c => !c.plain);
            const spots = chipSpots(phone, i, chips.length);
            // T824: Prod's click opens its panel, where its version's release notes are
            const press = () => i === 8 ? zoom(2, i) : select(i);
            const w = i === 8 ? nodeWidth(phone, count) : radius * 2;
            return <g key={name} className="stop" data-tone={tone} data-station={i}
              role="button" tabIndex={0} aria-label={[name,count,caption].join(', ')}
              onClick={press} onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); press(); }
              }}>
              <rect x={x-w/2-8} y={y-radius-8} width={w+16} height={radius*2+16} rx={radius+8} fill="var(--ground)" />
              <rect className="ring" x={x-w/2} y={y-radius} width={w} height={radius*2} rx={radius} />
              <text className="count" x={x} y={y} dy=".355em" textAnchor="middle">{count}</text>
              {phone && <text className="compact" textAnchor="middle" x={x} y={y+34}>{name}</text>}
              <g className="station-label" transform={`translate(${lx} ${ly})`} textAnchor={anchor}>
                <text>{name}</text>
                <text className="caption" y={phone ? 18 : 24}>{caption}</text>
              </g>
              {!!lanes[i].length && <g className="lanes" data-dense={lanes[i].length > 6 || undefined}>{lanes[i].map((c,j) =>
                <LaneChip key={c.id} card={c} phone={phone} station={i} index={j} count={lanes[i].length} peek={peek} />)}
                {cards.length > lanes[i].length && <text className="more" textAnchor={phone ? 'start' : 'middle'} dy=".35em"
                  transform={`translate(${morePlace(phone,i)})`}>+{cards.length - lanes[i].length} more</text>}</g>}
              {/* T802: fades with its node off the visible map (camera.ts cull) */}
              <g className="chips">{spots.map(([cx,cy],j) => { const c = chips[j];
                return <Peek key={c.id} id={c.id} on={peek && focus.level === 1} placement="bottom">
                  <g className="ticket parked" data-chip={c.id} role="button" tabIndex={peek && focus.level === 1 ? 0 : -1}
                    aria-label={c.id + ': ' + c.title} {...chip(c.id, peek && focus.level === 1)} transform={`translate(${cx} ${cy})`}>
                    <rect x="-14" y="-6" width="28" height="12" rx="2" />
                    <text textAnchor="middle" dy=".35em">{c.id}</text>
                  </g>
                </Peek>; })}</g>
            </g>;
          })}
          {pm && <PmStop pm={pm} phone={phone} radius={radius} />}
          {!!returns.length && <g className="signals" textAnchor={phone ? 'start' : 'middle'} transform={phone ? 'translate(157 291)' : 'translate(320 275)'}>
            <text fill="var(--muted)">{returns.some(c => c.history?.backs.at(-1)?.notice) ? 'Returns & notices' : 'Sent back'}</text>
            {returns.slice(0,4).map((c,i) => <text fill="var(--stop)" key={c.id} y={(i+1)*22}>{c.id} · {c.history?.backs.at(-1)?.notice ? 'auto rebase' : c.history?.backs.at(-1)?.why ?? 'unclassified'}</text>)}
          </g>}
        </g>
      </svg>
      {settled && focus.level === 2 && <aside className="flow-panel" aria-label="Station details">
        <header>Details · {focus.station === 8 && !v.live ? 'no version' : words(selected.rows.length)}<h2>{selected.name}</h2>
          <button type="button" className="flow-close" aria-label="Close details" title="Close details" onClick={() => {
            // the × goes with the panel: the focus moves to its station
            svg.current?.querySelector<SVGGElement>(`[data-station="${focus.station}"]`)?.focus({ preventScroll: true });
            zoom(-1);
          }}>×</button>
        </header>
        <div className="flow-panel-body">
        {focus.station === 4 && state.landing && <p>{state.landing}</p>}
        {focus.station === 4 && feed?.last && <SignalLine station={4} label={feed.last.outcome} kind="Info" at={feed.last.at} />}
        {focus.station === 5 ? <>
          {!selected.rows.length && !v.later.length && <p>No cards here.</p>}
          {rowsOf(null)}
          {v.later.map(g => <section key={g.version} className="flow-version" data-version={g.version}>
            {planHead(g)}
            {rowsOf(g.version!)}
          </section>)}
        </> : focus.station === 6 ? <>
          {v.next ? <section className="flow-version" data-version={v.next.version}>
            {planHead(v.next, true)}
            {rowsOf(v.next.version!)}
          </section> : <p>Nothing to release.</p>}
        </> : focus.station === 7 ? <>
          {!v.waiting.length && <p>Nothing to deploy.</p>}
          {v.waiting.map(t => <section key={t.tag} className="flow-version" data-version={t.tag}>
            {tagHead(t, 'tagged' + (t.date ? ' ' + day(t.date) : ''))}
            {rowsOf(t.tag)}
          </section>)}
        </> : focus.station === 8 ? <>
          {v.live ? <section className="flow-version" data-version={v.live.tag}>
            {tagHead(v.live, 'deployed ' + day(v.live.deploy!.deployedAt!))}
            <Notes version={v.live.tag} />
            {!!v.live.lines.length && <details className="flow-shipped"><summary>{words(v.live.lines.length)}</summary>{rowsOf(v.live.tag)}</details>}
          </section> : <p>{v.deploy ? 'Nothing deployed yet.' : 'Which version is in production isn’t recorded: this project has no deploy command.'}</p>}
          {!!v.past.length && <section className="flow-past" aria-label="Past versions">
            <h3>Past versions</h3>
            {v.past.map(t => <details key={t.tag} data-version={t.tag}>
              <summary>{t.tag} · {words(t.lines.length)}{t.deploy?.deployedAt ? ' · deployed ' + day(t.deploy.deployedAt) : t.date ? ' · tagged ' + day(t.date) : ''}</summary>
              {t.heading && <p className="flow-version-heading">{t.heading}</p>}
              {/* the newest tag, when an older one was put back over it: it can go out again */}
              {v.deploy?.next?.version === t.tag && <DeployActions version={t.tag} deploy={v.deploy} onDeploy={m.deployGo} />}
              {t.lines.map((l,j) => { const code = codeOf(l.text);
                return row({ id: code ?? l.id ?? t.tag + ' ' + j, plain: !code || undefined, title: releaseLine(l.text).text, wait: '', age: NaN }, t.tag + j); })}
            </details>)}
          </section>}
        </> : <>
          {!selected.cards.length && <p>No cards here.</p>}
          {selected.cards.map(c => row(c))}
        </>}
        </div>
      </aside>}
    </div>
    {state.landing && <div className="flow-status">{state.landing}</div>}
  </main>;
}
