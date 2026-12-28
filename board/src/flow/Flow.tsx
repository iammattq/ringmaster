import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { Button, Tooltip } from '@levain/ui-react';
import { Move } from 'lucide-react';
import type { BoardState } from '../../../core/types';
import { cardAt, chipOf, Fold, LaneChip, named, Train, Transfers, WaitLines } from './Trains';
import { Arranged, Grid, NoRoom, reason, useArrange } from './Arrange';
import { DEMO } from '../api';
import { maybeThrow } from '../boundary';
import { SignalLine } from './Signal';
import { StopList } from './StopList';
import { useCamera } from './camera';
import { mapAt, unusedBy, useComing } from './coming';
import { captionLines, carry, chipsOf, codeOf, elapsed, landingCaption, seated, stations, versionsOf, type Card, type Feed, type Tag } from './model';
import { DeployActions, GREEN } from '../Release';
import { LandingLine } from '../ly1/PmLog';
import { ThinkingMark } from '../ly1/ThinkingMark';
import { releaseLine } from '../release-lists';
import { cardOf } from '../ly1/shape/CardFace';
import { useShapeContext } from '../ly1/shape/context';
import { day } from '../time';
import { bend, branch, chipSpots, lane, layout, morePlace, returnsPlace, rounded, shownOn } from './layout';
import { Notes } from './Notes';
import { NowLine } from './NowLine';
import { MoreCards, pillOf, ReleaseCount, warnedGroup } from './ReleaseCount';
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

function useFeed(state: BoardState) {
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
    if (DEMO) return;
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
  }, [query, signature, state.landing]);
  return { feed, offline };
}

/** The arrow keys look that way: the map moves the other. */
const arrows: Record<string, [number, number]> = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] };
const words = (n: number) => n + (n === 1 ? ' card' : ' cards');

/** `arrangeAt`: the place for Arrange's button, in the row above the map (Shape.tsx). */
export function Flow({ state, phone, pm, arrangeAt }: { state: BoardState; phone: boolean; pm?: FlowPm; arrangeAt?: HTMLElement | null }) {
  maybeThrow('map');
  const { feed, offline } = useFeed(state);
  const reduced = useSyncExternalStore(observeMotion, () => matchMedia(motionQuery).matches, () => false);
  // T834: where each card was at the last push, so this one never moves it back
  const last = useRef<ReturnType<typeof stations>>(undefined), now = Date.now();
  const live = carry(last.current, stations(state, feed, now), now);
  useLayoutEffect(() => { last.current = live; });
  // T1105: PR checks and Landing CI only where the project uses them or a card is there; the stops are the ones that map is for
  const ways = useRef<number[][]>([]), atOnce = useRef(reduced), shown = useComing(live, unusedBy(state), ways, atOnce), { stops } = shown;
  // T846: the computer's map is the one arranged in this browser, if there is one
  const box = useRef<HTMLDivElement>(null), arranging = useArrange(box, phone, shown.gone), { size } = arranging;
  useLayoutEffect(() => { atOnce.current = reduced || arranging.on; }, [reduced, arranging.on]);
  const map = shown.from ? mapAt(shown, gone => layout(arranging.of(gone))) : arranging.map, { tracks, fans, gone = [], mix, stops: positions } = layout(map);
  const line = shownOn(gone);
  // T815: Review, PR checks and Landing CI fan out as Building does, a lane per card; T878: on a short line the last can be a count
  const seats = stops.map((s, i) => i >= 1 && i <= 4 ? seated(map, i, s.cards) : { cards: [], folded: [], count: 0 }), lanes = seats.map((s, i) => i > 1 ? s.count : 0);
  const builds = seats[1].cards, building = seats[1].count, returns = stops[1].cards.filter(c => c.history?.backs.length);
  const packed = (i: number, n: number) => n > 6 || (i === 1 ? branch(map, 0, n) : lane(map, i, 0, n)).inline, dense = packed(1, building);
  /** The builds that were in the count: one that has a lane again is at its place, it doesn't set out from Building. */
  const folded = useRef(new Set<string>());
  useEffect(() => { folded.current = new Set(seats[1].folded.map(c => c.id)); });
  const { svg, still, level, zoom, home, nudge, tapped, grab } = useCamera(phone, reduced, size, arranging.canvas);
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
  // T1105: the station whose details are open goes: they close
  const goes = !!panel && shown.gone.includes(panel.station);
  useLayoutEffect(() => {
    const on = document.activeElement?.closest('.flow-panel, [data-station]');
    if (on && (goes && on.matches('.flow-panel') || shown.gone.includes(+(on.getAttribute('data-station') ?? NaN)))) svg.current!.focus({ preventScroll: true });
    if (goes) setPanel(undefined);
  }, [goes, String(shown.gone)]);
  const radius = phone ? 15 : 21;
  const opens = level > 0, peek = still && opens && !arranging.on;
  const cards = useCards(), { chip, pinned, unpin } = cards;
  // T827: a card held open goes once the map moves under it, or its card or the map does
  const pin = pinned && still && !arranging.on && cardOf(state, pinned) ? pinned : undefined;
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
  // T1064: what had the focus left the details and no other card took it (its list is empty now): the close button does, so
  // that Escape still closes them; once a window over them has closed, as in StopList
  const inPanel = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (!panel) inPanel.current = null;
    else if (inPanel.current && !inPanel.current.isConnected && document.activeElement === document.body) box.current?.querySelector<HTMLElement>('.flow-close')?.focus({ preventScroll: true });
  });
  const listed = returnsPlace(map), { m, open } = useShapeContext();
  const v = versionsOf(state), loose = state.doneGroups?.find(g => g.status === 'none');
  // T835: Prod's node is a check; the version it holds is in its label, its age in one unit ("3d") so the longest fits the map
  const inProd = v.live && `${v.live.tag} · deployed ${elapsed(Math.max(0, Date.now() - Date.parse(v.live.deploy!.deployedAt!)) / 60000).split(' ')[0]}`;
  /** T1064: a version's cards, under its head. */
  const list = (cards: Card[], of: string, lead = false) => !!cards.length && <StopList state={state} station={panel!.station} cards={cards} of={of} lead={lead} />;
  /** The first of a stop's versions with a card listed: its list takes the focus. */
  const first = (versions: (string | null)[]) => versions.find(x => selected.rows.some(c => (c.version ?? null) === x));
  const listOf = (version: string | null, lead = false) => list(selected.rows.filter(c => (c.version ?? null) === version), version ?? 'Not in a release yet', lead);
  // T800: a tag's head, its summary line as its heading (never a card), its count without that line, its deploy
  const tagHead = (t: Tag, pill: string) => <>
    <div className="flow-version-head"><h3>{t.tag}</h3><span className="flow-pill">{pill}</span></div>
    {t.heading && <p className="flow-version-heading">{t.heading}</p>}
    <small data-release-count>{words(t.lines.length)}</small>
    <DeployActions version={t.tag} deploy={v.deploy} onDeploy={m.deployGo} />
  </>;
  // T824: a planned version's head; the next one's has Release…: the release dialog, its ReleaseActions
  const planHead = (g: NonNullable<typeof v.next>, next = false) => {
    const pv = state.releases?.versions.find(x => x.version === g.version);
    const pill = pillOf(pv, !!(pv?.go ?? (next ? state.releases?.cut?.go : undefined)));
    return <>
      <div className="flow-version-head"><h3>{g.version}</h3><span className="flow-pill" data-release-pill title={pill.title}>{pill.busy && <ThinkingMark />}{pill.label}</span>
        {next && <Button size="sm" variant="primary" className={GREEN} data-release-open disabled={pill.status === 'releasing' || !m.cut}
          onClick={() => open({ kind: 'release', id: g.version! })}>Release…</Button>}</div>
      <ReleaseCount g={g} state={state} />
    </>;
  };
  return <CardsContext.Provider value={cards}><Arranged.Provider value={typeof map === 'object' ? map : undefined}><main data-phone={phone || undefined} className="rm-flow" aria-label="Flow">
    <NowLine state={state} phone={phone} />
    <div ref={box} className="flow-map" data-dense={dense || undefined} data-level={level} data-arranging={arranging.on || undefined} data-coming={!!shown.from || undefined}>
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
          {[1, 2, 3, 4].filter(i => fans[i]).map(i => (i > 1 ? lanes[i] ? Array.from({ length: lanes[i] }, (_,j) => lane(map,i,j,lanes[i]).d) : [rounded(tracks[i]!, bend(map))]
            : Array.from({ length: building || 1 }, (_,j) => branch(map,j,building || 1).d)).map((d,j) =>
              <path key={i + '-' + j} className="line-reach" data-line={i} d={d} onClick={() => select(i)} />))}
          {tracks.map((points,i) => points && !lanes[i] && <path key={i} className="rail" d={rounded(points, bend(map))}
            strokeDasharray={i === 7 ? '1 17' : undefined} opacity={mix?.laid[i]} data-tone={stops[i === 7 ? 8 : i === 2 ? line[line.indexOf(2) + 1] : i].tone} />)}
          {seats.map(({ cards, folded, count: n },i) => i > 1 && [...cards, ...folded.length ? [undefined] : []].map((card,j) => <path key={'lane-'+(card?.id ?? i)} className="rail lane" data-lane={i} opacity={mix?.laid[i]}
            data-dense={packed(i,n) || undefined} data-tone={(card ? card.failed : folded.some(c => c.failed)) ? 'stop' : stops[i].rest} d={lane(map,i,j,n).d} />))}
          {!building && <path className="rail" data-tone="idle" d={branch(map,0,1).d} />}
          {builds.map((card,index) => <path key={'rail-'+card.id} className="rail branch" data-tone={card.failed ? 'stop' : 'good'} d={branch(map,index,building).d} />)}
          {!!seats[1].folded.length && <path className="rail branch" data-tone={seats[1].folded.some(c => c.failed) ? 'stop' : 'good'} d={branch(map,building-1,building).d} />}
          <WaitLines stops={stops} phone={phone} />
          {builds.map((card,index) => <Train key={card.id} card={card} phone={phone} index={index}
            count={building} instant={reduced || arranging.on} placed={folded.current.has(card.id)} arranging={arranging.on} ready={!!feed || offline || DEMO} peek={peek} opens={opens} />)}
          {stops.map(({ name, cards, tone, caption: word, count }, i) => {
            if (gone.includes(i) && !mix?.shown[i]) return null;
            const [x,y,lx,ly,anchor] = positions[i];
            const prod = i === 8, caption = prod && inProd || word;
            const chips = i >= 1 && i <= 4 ? [] : chipsOf(cards, i);
            const spots = chipSpots(map, i, chips.length);
            return <g key={name} className="stop" data-tone={tone} data-station={i} opacity={mix?.shown[i]}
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
              <g className="station-label" transform={`translate(${lx} ${ly})`} textAnchor={anchor} style={{ opacity: mix?.named[i] }}>
                <text>{name}</text>
                <text className="caption" y={phone ? 18 : 24}>{i === 4 && caption.startsWith('Running')
                  ? <TimeLeft round={state.landingProgress} queued={cards.length} />
                  : i ? caption : captionLines(caption).map((words, j) => <tspan key={j} x={0} dy={j ? '1.25em' : undefined}>{words}</tspan>)}</text>
              </g>
              {i === 1 && !!seats[1].folded.length && <g className="lanes">{fold(1)}</g>}
              {!!lanes[i] && <g className="lanes" data-dense={packed(i,lanes[i]) || undefined} opacity={mix?.laid[i]}>{seats[i].cards.map((c,j) =>
                <LaneChip key={c.id} card={c} tone={c.failed ? 'stop' : stops[i].rest} phone={phone} station={i} index={j} count={lanes[i]} instant={reduced || arranging.on} peek={peek} opens={opens} />)}
                {fold(i)}
                {!seats[i].folded.length && cards.length > lanes[i] && <text className="more" textAnchor={fans[i]!.upright ? 'start' : 'middle'} dy=".35em"
                  transform={`translate(${morePlace(map,i)})`}>+{cards.length - lanes[i]} more</text>}</g>}
              {/* T802: fades once it's off the visible map (camera.ts cull) */}
              <g className="chips" style={{ opacity: mix?.named[i] }}>{spots.map(([cx,cy],j) => { const c = chips[j];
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
          <Transfers key={phone ? 'phone' : 'desktop'} stops={stops} phone={phone} reduced={reduced} ways={ways} landed={shown.landed} />
          {!!returns.length && <g className="signals" textAnchor={listed.anchor} transform={`translate(${listed.at.join(' ')})`}>
            <text fill="var(--muted)">{returns.some(c => c.history?.backs.at(-1)?.notice) ? 'Returns & notices' : 'Sent back'}</text>
            {returns.slice(0,4).map((c,i) => <text fill="var(--stop)" key={c.id} y={(i+1)*22}>{c.id} · {c.history?.backs.at(-1)?.notice ? 'auto rebase' : c.history?.backs.at(-1)?.why ?? 'unclassified'}</text>)}
          </g>}
        </g>
      </svg>
      {/* T842: no landing notice here: Landing CI's details have the whole line */}
      {offline && <p className="flow-corner" role="status">History unavailable</p>}
      {arranging.on && <div className="flow-arrange">
        <span role="status" data-refused={!!arranging.no || undefined}>{arranging.no ? reason(arranging.no.why, [...stops.map(s => s.name), 'PM']) : 'Drag a station to move it'}</span>
        <button type="button" disabled={!arranging.moved} onClick={arranging.reset}>Reset</button>
      </div>}
      {panel && <aside key={panel.station} className="flow-panel" data-left={panel.left || undefined} aria-label="Station details"
        onFocus={e => { if (e.currentTarget.contains(e.target)) inPanel.current = e.target; }}
        // from anything in it; not from a window opened over it, whose keys come through here too
        onKeyDown={e => { if (e.key === 'Escape' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.defaultPrevented && e.currentTarget.contains(e.target as Element)) { e.preventDefault(); close(); } }}>
        <header>Details · {panel.station === 8 && !v.live ? 'no version' : words(selected.rows.length)}<h2>{selected.name}</h2>
          <button type="button" className="flow-close" aria-label="Close details" title="Close details" onClick={close}>×</button>
        </header>
        <div className="flow-panel-body">
        {panel.station === 4 && state.landing && <div className="flow-round"><LandingLine landing={state.landing} progress={state.landingProgress} /></div>}
        {panel.station === 4 && feed?.last && <SignalLine station={4} label={feed.last.outcome} kind="Info" at={feed.last.at} />}
        {panel.station === 5 ? <>
          {!selected.rows.length && !v.later.length && <p>No cards here.</p>}
          {loose && warnedGroup(state) === loose ? <section className="flow-version" data-version="none">
            <div className="flow-version-head"><h3>Not in a release yet</h3></div>
            <ReleaseCount g={loose} state={state} />
            {listOf(null, true)}
          </section> : listOf(null, true)}
          {loose && <MoreCards g={loose} />}
          {v.later.map(g => <section key={g.version} className="flow-version" data-version={g.version}>
            {planHead(g)}
            {listOf(g.version!, g.version === first([null, ...v.later.map(x => x.version)]))}
            <MoreCards g={g} />
          </section>)}
        </> : panel.station === 6 ? <>
          {v.next ? <section className="flow-version" data-version={v.next.version}>
            {planHead(v.next, true)}
            {listOf(v.next.version!, true)}
            <MoreCards g={v.next} />
          </section> : <p>Nothing to release.</p>}
        </> : panel.station === 7 ? <>
          {!v.waiting.length && <p>Nothing to deploy.</p>}
          {v.waiting.map(t => <section key={t.tag} className="flow-version" data-version={t.tag}>
            {tagHead(t, 'tagged' + (t.date ? ' ' + day(t.date) : ''))}
            {listOf(t.tag, t.tag === first(v.waiting.map(x => x.tag)))}
          </section>)}
        </> : panel.station === 8 ? <>
          {v.live ? <section className="flow-version" data-version={v.live.tag}>
            {tagHead(v.live, 'deployed ' + day(v.live.deploy!.deployedAt!))}
            <Notes version={v.live.tag} />
            {!!v.live.lines.length && <details className="flow-shipped"><summary>{words(v.live.lines.length)}</summary>{listOf(v.live.tag)}</details>}
          </section> : <p>{v.deploy ? 'Nothing deployed yet.' : 'Which version is in production isn’t recorded: this project has no deploy command.'}</p>}
          {!!v.past.length && <section className="flow-past" aria-label="Past versions">
            <h3>Past versions</h3>
            {v.past.map(t => <details key={t.tag} data-version={t.tag}>
              <summary>{t.tag} · {words(t.lines.length)}{t.deploy?.deployedAt ? ' · deployed ' + day(t.deploy.deployedAt) : t.date ? ' · tagged ' + day(t.date) : ''}</summary>
              {t.heading && <p className="flow-version-heading">{t.heading}</p>}
              {/* the newest tag, when an older one was put back over it: it can go out again */}
              {v.deploy?.next?.version === t.tag && <DeployActions version={t.tag} deploy={v.deploy} onDeploy={m.deployGo} />}
              {list(t.lines.map((l,j) => { const code = codeOf(l.text);
                return { id: code ?? l.id ?? t.tag + ' ' + j, plain: !code || undefined, title: releaseLine(l.text).text, wait: '', age: NaN, version: t.tag }; }), t.tag)}
            </details>)}
          </section>}
        </> : <>
          {!selected.cards.length && <p>No cards here.</p>}
          {!!selected.cards.length && <StopList state={state} station={panel.station} cards={selected.cards} />}
        </>}
        </div>
      </aside>}
    </div>
    {/* T1064: as high as the tabs it is beside. No tooltip while it's on: an open one takes the Escape that ends Arrange */}
    {!phone && arrangeAt && createPortal(<Tooltip content={arranging.on ? '' : 'Arrange'} placement="left">
      <Button size="icon" variant="ghost" Icon={Move} iconOnly className="h-8 w-8" active={arranging.on} aria-pressed={arranging.on} aria-label="Arrange"
        onClick={() => { setPanel(undefined); arranging.setOn(!arranging.on); }} />
    </Tooltip>, arrangeAt)}
    {pin && <Pinned key={pin + phone} id={pin} grab={face => grab.current(face)} reason={seat?.cards.find(c => c.id === pin)?.reason} place={place} at={() => chipOf(svg.current!, pin)} />}
  </main></Arranged.Provider></CardsContext.Provider>;
}
