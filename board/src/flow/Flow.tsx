import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { Button } from '@levain/ui-react';
import type { BoardState } from '../../../core/types';
import { cardAt, chipOf, Fold, LaneChip, named, Train, Transfers, WaitLines } from './Trains';
import { Arranged, Grid, NoRoom, reason, useArrange } from './Arrange';
import { DEMO } from '../api';
import { SignalLine } from './Signal';
import { HistoryFold, Queued } from './Queued';
import { useCamera } from './camera';
import { carry, chipsOf, codeOf, elapsed, landingCaption, seated, stations, versionsOf, type Card, type Feed, type Tag } from './model';
import { DeployActions, GREEN } from '../Release';
import { releaseLine } from '../release-lists';
import { kanbanCardOf, pillOf } from '../ly1/shape/Kanban';
import { useShapeContext } from '../ly1/shape/context';
import { day } from '../time';
import { bend, branch, chipSpots, lane, layout, morePlace, returnsPlace, rounded, type Which } from './layout';
import { Notes } from './Notes';
import { CardsContext, Peek, Pinned, useCards } from './Peek';
import { PmStop, type FlowPm } from './PmStop';
import './flow.css';

const motionQuery = '(prefers-reduced-motion: reduce)';
function observeMotion(update: () => void) {
  const media = matchMedia(motionQuery);
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
}

/** T834: Landing CI's time left, a line that ticks on its own: the map doesn't render for it. */
function TimeLeft({ round, queued }: { round: BoardState['landingProgress']; queued: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return landingCaption(round, queued, now);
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

/** The arrow keys look that way: the map moves the other. */
const arrows: Record<string, [number, number]> = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] };
const words = (n: number) => n + (n === 1 ? ' card' : ' cards');

export function Flow({ state, phone, visible, pm }: { state: BoardState; phone: boolean; visible: boolean; pm?: FlowPm }) {
  const { feed, offline } = useFeed(state, visible);
  const reduced = useSyncExternalStore(observeMotion, () => matchMedia(motionQuery).matches, () => false), instant = reduced || !visible;
  // T834: where each card was at the last push, so this one never moves it back
  const last = useRef<ReturnType<typeof stations>>(undefined), now = Date.now();
  const stops = carry(last.current, stations(state, feed, now), now);
  useLayoutEffect(() => { last.current = stops; });
  // T846: the computer's map is the one arranged in this browser, if there is one
  const box = useRef<HTMLDivElement>(null), arranging = useArrange(box, phone, visible), { size } = arranging;
  const map: Which = arranging.map ?? phone, { tracks, fans, stops: positions } = layout(map);
  // T815: Review, PR checks and Landing CI fan out as Building does, a lane per card; T878: on a short line the last can be a count
  const seats = stops.map((s, i) => i >= 1 && i <= 4 ? seated(map, i, s.cards) : { cards: [], folded: [], count: 0 }), lanes = seats.map((s, i) => i > 1 ? s.count : 0);
  const builds = seats[1].cards, building = seats[1].count, returns = stops[1].cards.filter(c => c.history?.backs.length);
  const packed = (i: number, n: number) => n > 6 || (i === 1 ? branch(map, 0, n) : lane(map, i, 0, n)).inline, dense = packed(1, building);
  /** The builds that were in the count: one that has a lane again is at its place, it doesn't set out from Building. */
  const folded = useRef(new Set<string>());
  useEffect(() => { folded.current = new Set(seats[1].folded.map(c => c.id)); });
  const { svg, still, level, zoom, home, nudge, tapped, grab } = useCamera(phone, instant, size, arranging.canvas);
  // T823: the station whose details are open, and the side of the map they sit on: the one its station isn't
  const [panel, setPanel] = useState<{ station: number; left: boolean }>();
  const selected = stops[panel?.station ?? 0];
  function select(station: number) {
    if (arranging.on) return;
    unpin(); // a click has already, a key hasn't
    const map = svg.current!.getBoundingClientRect(), ring = svg.current!.querySelector(`[data-station="${station}"] .ring`)!.getBoundingClientRect();
    setPanel({ station, left: (ring.left + ring.right) / 2 > map.left + map.width * (phone ? .5 : .6) });
  }
  function close() {
    // the focus moves to the panel's station
    svg.current?.querySelector<SVGGElement>(`[data-station="${panel?.station}"]`)?.focus({ preventScroll: true });
    setPanel(undefined);
  }
  const radius = phone ? 15 : 21;
  const opens = level > 0, peek = still && opens && !arranging.on;
  const cards = useCards(), { chip, pinned, unpin } = cards;
  // T827: a card held open goes once the map moves under it, or its card or the map does
  const pin = pinned && still && visible && !arranging.on && kanbanCardOf(state, pinned) ? pinned : undefined;
  useEffect(() => { if (pinned && !pin) unpin(); }, [pinned, pin, unpin]);
  const seat = stops.find(s => s.cards.some(c => c.id === pin));
  const place = seat ? [stops.indexOf(seat), seat.cards.findIndex(c => c.id === pin), seat.cards.length].join() : '';
  /** A station's count of the cards its lanes have no room for. */
  const fold = (i: number) => !!seats[i].folded.length && <Fold cards={seats[i].folded} all={!seats[i].cards.length} tone={i === 1 ? 'good' : stops[i].rest}
    station={i} index={seats[i].count - 1} count={seats[i].count} phone={phone} />;
  /** T827: a tap on a card's car or chip, or near it, holds the card open at every zoom, before the station or the line under
   *  it; a chip, its details and a station's own circle and name keep theirs. The click that ends a drag or a pinch is no
   *  tap: on a station, a chip or the PM's stop. T846: nor is any while the stations are being arranged. */
  function tap(e: MouseEvent) {
    if (!tapped() || arranging.on) return e.stopPropagation();
    const on = e.target as Element;
    if (on.closest('[data-chip], .member, .fold') || on.closest('.stop') && !on.closest('.lanes')) return;
    const id = cardAt(svg.current!, e.clientX, e.clientY);
    if (id && cards.show(id, e.nativeEvent)) e.stopPropagation();
  }
  /** T1051: a press on the map where there is nothing to press closes a station's details. The click that ends a drag or a
   *  pinch, or that held a card open, never gets here (`tap`). */
  function away(e: MouseEvent) {
    if (panel && !(e.target as Element).closest('.stop, .pm-stop, .line-reach, .lane-chip, [data-chip], .member, .fold')) close();
  }
  const listed = returnsPlace(map), { m, open } = useShapeContext();
  const v = versionsOf(state);
  // T835: Prod's node is a check; the version it holds is in its label, its age in one unit ("3d") so the longest fits the map
  const inProd = v.live && `${v.live.tag} · deployed ${elapsed(Math.max(0, Date.now() - Date.parse(v.live.deploy!.deployedAt!)) / 60000).split(' ')[0]}`;
  const row = (c: Card, key: string = c.id) => <Peek key={key} id={c.id} reason={c.reason} on={peek} placement={phone ? 'bottom' : 'left'}><article tabIndex={0} data-row={c.id}>
    {(!c.plain || c.member || elapsed(c.age)) && <small>{!c.plain && <b>{c.id}</b>} {c.member} {elapsed(c.age)}</small>}
    {c.title.length > 160 ? <details className="full-title"><summary>{c.title.slice(0,150)}…</summary>{c.title}</details> : <p>{c.title}</p>}
    {c.reason && <small className="flow-reason" data-rule={c.rule}>{c.reason}</small>}
    {(!c.reason || c.waitsOn && !c.rule) && c.wait && <small>{c.wait}</small>}
    {c.context && <SignalLine {...c.context} />}
    <HistoryFold history={c.history} />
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
  return <CardsContext.Provider value={cards}><Arranged.Provider value={arranging.map}><main data-phone={phone || undefined} className="rm-flow" hidden={!visible} aria-label="Flow">
    <div ref={box} className="flow-map" data-dense={dense || undefined} data-level={level} data-arranging={arranging.on || undefined}>
      <svg ref={svg} tabIndex={0} onClickCapture={tap} onClick={away} onKeyDown={e => {
        if (e.altKey || e.ctrlKey || e.metaKey) return; // the browser's own: back, its zoom
        if (e.key === '+' || e.key === '=') zoom(1);
        else if (e.key === '-') zoom(-1);
        else if (e.key === 'Escape' && arranging.on) return; // it leaves Arrange (Arrange.tsx)
        else if (e.key === 'Escape' && panel) close();
        else if (e.key === 'Home' || e.key === 'Escape') home();
        else if (e.key in arrows) nudge(...arrows[e.key]);
        else return;
        e.preventDefault();
      }} viewBox={`0 0 ${size.width} ${size.height}`} preserveAspectRatio={phone ? 'xMidYMin slice' : undefined} aria-label="Work from Queued to Prod">
        <Grid />
        <g>
          {arranging.no && <NoRoom no={arranging.no} radius={radius} />}
          {/* T827: a tap on a station's lines, between its cards, opens the station: unseen, wide enough for a finger, under everything */}
          {[1, 2, 3, 4].map(i => (i > 1 ? lanes[i] ? Array.from({ length: lanes[i] }, (_,j) => lane(map,i,j,lanes[i]).d) : [rounded(tracks[i]!, bend(map))]
            : Array.from({ length: building || 1 }, (_,j) => branch(map,j,building || 1).d)).map((d,j) =>
              <path key={i + '-' + j} className="line-reach" data-line={i} d={d} onClick={() => select(i)} />))}
          {tracks.map((points,i) => points && !lanes[i] && <path key={i} className="rail" d={rounded(points, bend(map))}
            strokeDasharray={i === 7 ? '1 17' : undefined} data-tone={stops[i === 7 ? 8 : i === 2 ? 3 : i].tone} />)}
          {seats.map(({ cards, folded, count: n },i) => i > 1 && [...cards, ...folded.length ? [undefined] : []].map((card,j) => <path key={'lane-'+(card?.id ?? i)} className="rail lane" data-lane={i}
            data-dense={packed(i,n) || undefined} data-tone={(card ? card.failed : folded.some(c => c.failed)) ? 'stop' : stops[i].rest} d={lane(map,i,j,n).d} />))}
          {!building && <path className="rail" data-tone="idle" d={branch(map,0,1).d} />}
          {builds.map((card,index) => <path key={'rail-'+card.id} className="rail branch" data-tone={card.failed ? 'stop' : 'good'} d={branch(map,index,building).d} />)}
          {!!seats[1].folded.length && <path className="rail branch" data-tone={seats[1].folded.some(c => c.failed) ? 'stop' : 'good'} d={branch(map,building-1,building).d} />}
          <WaitLines stops={stops} phone={phone} visible={visible} />
          {builds.map((card,index) => <Train key={card.id} card={card} phone={phone} index={index}
            count={building} instant={instant || arranging.on} placed={folded.current.has(card.id)} arranging={arranging.on} ready={!!feed || offline || DEMO} peek={peek} opens={opens} />)}
          {stops.map(({ name, cards, tone, caption: word, count }, i) => {
            const [x,y,lx,ly,anchor] = positions[i];
            const prod = i === 8, caption = prod && inProd || word;
            const chips = i >= 1 && i <= 4 ? [] : chipsOf(cards, i);
            const spots = chipSpots(map, i, chips.length);
            return <g key={name} className="stop" data-tone={tone} data-station={i}
              role="button" tabIndex={0} aria-label={(prod ? [name,caption] : [name,count,caption]).join(', ')}
              aria-expanded={panel?.station === i} onClick={() => select(i)} onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(i); }
              }}>
              <rect x={x-radius-8} y={y-radius-8} width={radius*2+16} height={radius*2+16} rx={radius+8} fill="var(--ground)" />
              <rect className="ring" data-prod={prod || undefined} x={x-radius} y={y-radius} width={radius*2} height={radius*2} rx={radius} />
              {/* lucide's Check, about its middle: as an <svg> it would take the phone map's own width */}
              {prod ? <path className="check" d="M8 -5.5 -3 5.5 -8 .5" transform={`translate(${x} ${y}) scale(${radius / 17})`} />
                : <text className="count" x={x} y={y} dy=".355em" textAnchor="middle">{count}</text>}
              {/* T826: beside the rail that leaves the ring, above where a fan's lanes fork */}
              {phone && <text className="compact" x={x+5} y={y+29}>{name}</text>}
              <g className="station-label" transform={`translate(${lx} ${ly})`} textAnchor={anchor}>
                <text>{name}</text>
                <text className="caption" y={phone ? 18 : 24}>{i === 4 && caption.startsWith('Running') && visible
                  ? <TimeLeft round={state.landingProgress} queued={cards.length} /> : caption}</text>
              </g>
              {i === 1 && !!seats[1].folded.length && <g className="lanes">{fold(1)}</g>}
              {!!lanes[i] && <g className="lanes" data-dense={packed(i,lanes[i]) || undefined}>{seats[i].cards.map((c,j) =>
                <LaneChip key={c.id} card={c} tone={c.failed ? 'stop' : stops[i].rest} phone={phone} station={i} index={j} count={lanes[i]} instant={instant || arranging.on} peek={peek} opens={opens} />)}
                {fold(i)}
                {!seats[i].folded.length && cards.length > lanes[i] && <text className="more" textAnchor={fans[i]!.upright ? 'start' : 'middle'} dy=".35em"
                  transform={`translate(${morePlace(map,i)})`}>+{cards.length - lanes[i]} more</text>}</g>}
              {/* T802: fades once it's off the visible map (camera.ts cull) */}
              <g className="chips">{spots.map(([cx,cy],j) => { const c = chips[j];
                return <Peek key={c.id} id={c.id} reason={c.reason} on={peek} placement="bottom">
                  <g className="ticket parked" data-chip={c.id} data-tone={c.rule ? 'rule' : c.waitsOn && 'stop'} role="button" tabIndex={peek ? 0 : -1}
                    aria-label={named(c)} {...chip(c.id, opens)} transform={`translate(${cx} ${cy})`}>
                    <rect x="-14" y="-6" width="28" height="12" rx="2" />
                    <text textAnchor="middle" dy=".35em">{c.id}</text>
                  </g>
                </Peek>; })}</g>
            </g>;
          })}
          {pm && <PmStop pm={pm} phone={phone} radius={radius} />}
          {/* over the stations: a moving card stops at each it passes */}
          <Transfers key={phone ? 'phone' : 'desktop'} stops={stops} phone={phone} still={!visible} reduced={reduced} />
          {!!returns.length && <g className="signals" textAnchor={listed.anchor} transform={`translate(${listed.at.join(' ')})`}>
            <text fill="var(--muted)">{returns.some(c => c.history?.backs.at(-1)?.notice) ? 'Returns & notices' : 'Sent back'}</text>
            {returns.slice(0,4).map((c,i) => <text fill="var(--stop)" key={c.id} y={(i+1)*22}>{c.id} · {c.history?.backs.at(-1)?.notice ? 'auto rebase' : c.history?.backs.at(-1)?.why ?? 'unclassified'}</text>)}
          </g>}
        </g>
      </svg>
      {/* T842: no landing notice here: Landing CI's details have the whole line */}
      {offline && <p className="flow-corner" role="status">History unavailable</p>}
      {!phone && <div className="flow-arrange">
        {arranging.on && <span role="status" data-refused={!!arranging.no || undefined}>{arranging.no ? reason(arranging.no.why, [...stops.map(s => s.name), 'PM']) : 'Drag a station to move it'}</span>}
        {arranging.on && <button type="button" disabled={!arranging.moved} onClick={arranging.reset}>Reset</button>}
        <button type="button" aria-pressed={arranging.on} onClick={() => { setPanel(undefined); arranging.setOn(!arranging.on); }}>Arrange</button>
      </div>}
      {panel && <aside key={panel.station} className="flow-panel" data-left={panel.left || undefined} aria-label="Station details">
        <header>Details · {panel.station === 8 && !v.live ? 'no version' : words(selected.rows.length)}<h2>{selected.name}</h2>
          <button type="button" className="flow-close" aria-label="Close details" title="Close details" onClick={close}>×</button>
        </header>
        <div className="flow-panel-body">
        {panel.station === 4 && state.landing && <p>{state.landing}</p>}
        {panel.station === 4 && feed?.last && <SignalLine station={4} label={feed.last.outcome} kind="Info" at={feed.last.at} />}
        {panel.station === 5 ? <>
          {!selected.rows.length && !v.later.length && <p>No cards here.</p>}
          {rowsOf(null)}
          {v.later.map(g => <section key={g.version} className="flow-version" data-version={g.version}>
            {planHead(g)}
            {rowsOf(g.version!)}
          </section>)}
        </> : panel.station === 6 ? <>
          {v.next ? <section className="flow-version" data-version={v.next.version}>
            {planHead(v.next, true)}
            {rowsOf(v.next.version!)}
          </section> : <p>Nothing to release.</p>}
        </> : panel.station === 7 ? <>
          {!v.waiting.length && <p>Nothing to deploy.</p>}
          {v.waiting.map(t => <section key={t.tag} className="flow-version" data-version={t.tag}>
            {tagHead(t, 'tagged' + (t.date ? ' ' + day(t.date) : ''))}
            {rowsOf(t.tag)}
          </section>)}
        </> : panel.station === 8 ? <>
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
          {panel.station ? selected.cards.map(c => row(c)) : !!selected.cards.length && <Queued state={state} cards={selected.cards} onClose={close} />}
        </>}
        </div>
      </aside>}
    </div>
    {pin && <Pinned key={pin + phone} id={pin} grab={face => grab.current(face)} reason={seat?.cards.find(c => c.id === pin)?.reason} place={place} at={() => chipOf(svg.current!, pin)} />}
  </main></Arranged.Provider></CardsContext.Provider>;
}
