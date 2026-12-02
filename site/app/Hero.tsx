'use client';
// The hero: a drawn board in front of three Claude Code terminals (T368); on the phone, in front of one (T380). The terminals stream on their own; a member
// who asks a question stops and waits. The visitor answers on the board, and that member carries on. The board is the
// real board's Your work stack (review 3, L-T380b): its compact cards in a row with the rest piled at the right (a pile
// with three edges behind on the phone); the question is the front Decide card, and a tap opens it, as on the board. Under
// prefers-reduced-motion the terminals are filled once and stay still; answering still works.
// The terminals' lines are appended straight to the DOM (dozens a second); the board is React state.
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Ring } from './Brand';
import { burst, canAsk, JOBS, MEMBERS, QUESTIONS, seeded, type Line, type Member, type Question } from './heroScript';

const MAX = 70;
const EVERY: Record<Member, number> = { eng1: 55, eng2: 120, eng3: 85 };
// the rest of the designer's stack: what else is waiting on them, still (the board's kinds, its ids, its one supporting line)
type Item = { id: string; kind: 'Decide' | 'Look'; title: string; line: string; q?: Question };
const REST: Item[] = [
  { id: 'L3', kind: 'Look', title: 'Album pages on a phone', line: 'The sleeve-first layout at 390 px, light and dark.' },
  { id: 'D6', kind: 'Decide', title: 'Shelf page: a grid or a list?', line: 'A grid shows more sleeves; a list fits more on a phone.' },
  { id: 'L2', kind: 'Look', title: 'Dark mode, second pass', line: 'The shelf and the album page in the dark theme.' },
  { id: 'D5', kind: 'Decide', title: 'Search: match record labels too?', line: 'Labels make search slower on the biggest shelves.' },
];
/** The board's stage strip: Queued, Briefed, Building, Review, For you, Merged. */
const STAGES = ['Queued', 'Briefed', 'Building', 'Review', 'For you', 'Merged'];
const CARDS: { m: Member; task: string; title: string }[] = [
  { m: 'eng1', task: 'T4', title: 'Album pages: the record, the story, the sleeve' },
  { m: 'eng2', task: 'T2', title: "Weekly letter: what's new on your shelf" },
  { m: 'eng3', task: 'T5', title: 'Release dates in your own time zone' },
];
const TERMS: { m: Member; cls: string; title: string }[] = [
  { m: 'eng2', cls: 't3', title: 'eng2 · claude · weekly-letter' },
  { m: 'eng3', cls: 't2', title: 'eng3 · claude · time-zones' },
  { m: 'eng1', cls: 't1', title: 'eng1 · claude · album-pages' },
];
/** The card's leave, in step with the stack card's transition (--duration-shift). */
const LEAVE_MS = 260;

type Card = { q: Question; enter: boolean; gone: boolean; nudge: boolean } | null;
const per = <T,>(v: T) => ({ eng1: v, eng2: v, eng3: v }) as Record<Member, T>;

export function Hero() {
  const stage = useRef<HTMLDivElement>(null);
  const outs = useRef(per<HTMLDivElement | null>(null));
  const answerRef = useRef<(q: Question, label: string) => void>(() => {});
  // the first question is open from the first paint (the effect asks it again, the same)
  const [waiting, setWaitingState] = useState<Record<Member, boolean>>({ ...per(false), [QUESTIONS[0].m]: true });
  const [log, setLog] = useState(per(''));
  const [card, setCard] = useState<Card>({ q: QUESTIONS[0], enter: false, gone: false, nudge: false });
  // the question's dialog, open from a tap on its card (the board's open-on-tap)
  const [asking, setAsking] = useState(false);
  const cardEl = useRef<HTMLElement>(null);
  const dlg = useRef<HTMLDivElement>(null);
  const wk = useRef<HTMLElement>(null);
  const answered = useRef(false);
  const dlgId = useId();

  useEffect(() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const rnd = seeded(7);
    const T = per(null as unknown as { queue: Line[]; acc: number; waiting: boolean });
    for (const m of MEMBERS) T[m] = { queue: [], acc: 0, waiting: false };
    const timers: ReturnType<typeof setTimeout>[] = [];
    const hidden = (m: Member) => getComputedStyle(outs.current[m]!.parentElement!).display === 'none';
    const later = (f: () => void, ms: number) => { const t = setTimeout(f, ms); timers.push(t); return t; };

    function line(m: Member, cls: string, text: string) {
      const out = outs.current[m]!, t = T[m];
      const d = document.createElement('div');
      if (cls === 'a' || cls === 's') { const b = document.createElement('b'); b.textContent = '⏺ '; d.appendChild(b); d.className = 'a'; d.appendChild(document.createTextNode(text)); }
      else { d.className = cls; d.textContent = text; }
      out.appendChild(d);
      while (out.childElementCount > MAX) out.firstChild!.remove();
      if ((cls === 'a' || cls === 's') && !t.waiting) setLog(l => ({ ...l, [m]: text }));
    }
    function step(m: Member) {
      const t = T[m];
      if (!t.queue.length) t.queue = burst(JOBS[m], rnd);
      const l = t.queue.shift()!;
      line(m, l[0], l[1]);
    }
    const fill = (m: Member, n: number) => { for (let i = 0; i < n; i++) step(m); };
    function setWaiting(m: Member, on: boolean) {
      T[m].waiting = on;
      setWaitingState(w => ({ ...w, [m]: on }));
    }

    // who takes a turn to ask: everyone while every terminal shows; on the phone (T380), whose terminal shows only as a
    // glimpse behind the board, only the members whose terminal is hidden, so the glimpsed one keeps streaming
    const asks = (m: Member) => canAsk(m, hidden);
    let qi = 0, open: Question | null = null, nudgeTimer: ReturnType<typeof setTimeout> | undefined, nextTimer: ReturnType<typeof setTimeout> | undefined;
    function ask(first: boolean) {
      let x = QUESTIONS[0];
      for (let n = 0; n < QUESTIONS.length; n++) { x = QUESTIONS[qi % QUESTIONS.length]; qi++; if (asks(x.m)) break; }
      open = x;
      T[x.m].queue = [];
      line(x.m, 's', 'Asked the PM: ' + x.q.split(': ')[1]);
      line(x.m, 'y', '  ⎿  Waiting for your answer on the board…');
      setWaiting(x.m, true);
      const enter = !first && !still;
      setAsking(false);
      setCard({ q: x, enter, gone: false, nudge: false });
      if (enter) requestAnimationFrame(() => requestAnimationFrame(() => setCard(c => c && c.q === x ? { ...c, enter: false } : c)));
      clearTimeout(nudgeTimer);
      nudgeTimer = later(() => setCard(c => c && c.q === x ? { ...c, nudge: true } : c), 4000);
    }
    answerRef.current = (x, label) => {
      if (open !== x) return;
      open = null;
      clearTimeout(nudgeTimer);
      answered.current = true;
      setAsking(false);
      setCard(c => c && { ...c, gone: true });
      later(() => setCard(c => c && c.q === x ? null : c), still ? 0 : LEAVE_MS);
      setWaiting(x.m, false);
      line(x.m, 'u', '> From you, via the PM: ' + label);
      line(x.m, 's', label === x.a[0] ? x.then : 'Going with "' + label + '". Reworking the plan.');
      clearTimeout(nextTimer);
      nextTimer = later(() => ask(false), 6000);
    };

    fill('eng1', 50); fill('eng3', 40); fill('eng2', 30);
    ask(true);
    if (still) return () => timers.forEach(clearTimeout);

    let on = true, last = 0, raf = 0;
    const io = new IntersectionObserver(e => { on = e[0].isIntersecting; });
    io.observe(stage.current!);
    function tick(now: number) {
      const dt = Math.min(100, now - (last || now)); last = now;
      if (on && !document.hidden) {
        for (const m of MEMBERS) {
          const t = T[m];
          if (t.waiting) continue;
          t.acc += dt;
          while (t.acc >= EVERY[m]) { t.acc -= EVERY[m]; step(m); }
        }
      }
      raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); io.disconnect(); timers.forEach(clearTimeout); for (const m of MEMBERS) outs.current[m]?.replaceChildren(); };
  }, []);

  // the dialog: its first answer takes the focus, Tab and Shift+Tab go round inside it; Escape or a tap outside closes it
  // and the focus goes back to the card. Answered, the card leaves the stack, so the focus goes to Your work instead
  useEffect(() => {
    if (!asking) return;
    dlg.current?.querySelector<HTMLElement>('.ans')?.focus();
    return () => {
      const to = answered.current ? wk.current : cardEl.current;
      answered.current = false;
      if (document.activeElement === document.body || dlg.current?.contains(document.activeElement)) to?.focus({ preventScroll: true });
    };
  }, [asking]);
  function onDialogKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') { e.stopPropagation(); setAsking(false); return; }
    if (e.key !== 'Tab') return;
    const f = [...e.currentTarget.querySelectorAll<HTMLElement>('button')];
    const at = f.indexOf(document.activeElement as HTMLElement);
    const to = e.shiftKey ? (at <= 0 ? f[f.length - 1] : null) : (at === -1 || at === f.length - 1 ? f[0] : null);
    if (to) { e.preventDefault(); to.focus(); }
  }

  // the board's header follows: "2 working · 1 waiting" while a question is open, "3 working" once it's answered
  const w = MEMBERS.filter(m => waiting[m]).length;
  const q = card?.q;
  const stack: Item[] = [...(card ? [{ id: card.q.id, kind: 'Decide' as const, title: card.q.q, line: card.q.why, q: card.q }] : []), ...REST];
  const count = stack.length - (card?.gone ? 1 : 0);
  return (
    <div className="stage" id="stage" ref={stage}>
      {TERMS.map(({ m, cls, title }) => (
        <div key={m} className={'term ' + cls} data-levain-scheme="dark" aria-hidden="true">
          <div className="tb"><i></i><i></i><i></i><span className="ttl mono">{title}</span><span className={'st mono' + (waiting[m] ? ' wait' : '')} data-st={m}>{waiting[m] ? 'waiting' : 'working'}</span></div>
          <div className="out mono" data-out={m} ref={el => { outs.current[m] = el; }}></div>
        </div>
      ))}
      <div className="win" role="region" aria-label="The Ringmaster board, a working demo">
        <div className="wtb" aria-hidden="true"><i></i><i></i><i></i><span className="url mono">localhost:4777</span></div>
        <div className="bhead"><Ring />Ringmaster <span className="proj">· Velour</span><span className="live" data-live>{3 - w + ' working' + (w ? ' · ' + w + ' waiting' : '')}</span></div>
        <section className="wk" aria-label="Your work" ref={wk} tabIndex={-1} data-blocks={card && !card.gone ? 'true' : undefined}>
          <div className="wk-head"><Glyph tone={card && !card.gone ? 'amber' : undefined} /><span className="h">Your work</span><span className="n" data-count>{count}</span><span className="all">Show all {count}</span></div>
          <div className="row">
            {stack.map((it, i) => {
              const live = !!it.q, gone = live && !!card?.gone;
              const style = { '--i': i, '--x': Math.min(i, 2), '--d': Math.max(0, i - 2) } as CSSProperties;
              const cls = 'card compact' + (live ? ' q' : '') + (live && card?.enter ? ' enter' : '') + (gone ? ' gone' : '') + (live && card?.nudge ? ' nudge' : '') + (i > 2 ? ' under-row' : '') + (i > 0 ? ' under-pile' : '');
              const face = (
                <>
                  <div className="meta"><span><Glyph tone={live ? 'amber' : undefined} /><span className="lead">{it.kind}</span> · {it.id}</span>{it.q && <span className="right">Blocks <u>{it.q.task}</u></span>}</div>
                  <h3 className="title">{it.title}</h3>
                  <p className="line">{it.line}</p>
                </>
              );
              return live
                ? <article key={it.id} ref={cardEl} className={cls} style={style} data-ask role="button" tabIndex={gone ? -1 : 0} aria-haspopup="dialog" aria-expanded={asking}
                    onClick={() => !gone && setAsking(true)} onKeyDown={e => { if (!gone && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setAsking(true); } }}>{face}</article>
                : <article key={it.id} className={cls} style={style} aria-hidden={i > 2 || undefined}>{face}</article>;
            })}
          </div>
        </section>
        <section className="ip" aria-label="In progress">
          <h4>In progress <span>{MEMBERS.length}</span></h4>
          <div className="ip-cards">
            {CARDS.map(({ m, task, title }) => {
              const at = waiting[m] ? 4 : 2;
              return (
                <article key={m} className={'card' + (waiting[m] ? ' waiting' : '')} data-m={m}>
                  <div className="meta"><span><Glyph tone={waiting[m] ? 'amber' : undefined} /><span className="lead">{m}</span> · {task}</span></div>
                  <h3 className="title">{title}</h3>
                  <div className="strip"><span className="pips" aria-hidden="true">{STAGES.map((s, k) => <i key={s} data-on={k <= at || undefined} />)}</span><span className="word">{STAGES[at]}</span></div>
                  <p className="line">{waiting[m] && q && q.m === m ? <><b>Asked just now:</b> {q.q}</> : <span className="mono">{log[m]}</span>}</p>
                </article>
              );
            })}
          </div>
        </section>
        {asking && q && !card?.gone && (
          <div className="ask" onClick={e => { if (e.target === e.currentTarget) setAsking(false); }}>
            <div className="ask-p" role="dialog" aria-modal="true" aria-labelledby={dlgId} ref={dlg} onKeyDown={onDialogKey}>
              <div className="meta"><span><Glyph tone="amber" /><span className="lead">Decide</span> · {q.id}</span><span className="right">Blocks <u>{q.task}</u></span></div>
              <h3 className="title" id={dlgId}>{q.q}</h3>
              <p className="why">{q.m} asks. {q.why}</p>
              {q.a.map((label, i) => (
                <button key={label} className={'ans' + (i === 0 ? ' rec' : '')} onClick={() => answerRef.current(q, label)}>
                  <span className="k">{i + 1}</span><span>{label}</span>{i === 0 && <span className="pm">PM recommends</span>}
                </button>
              ))}
              <button className="x" aria-label="Close" onClick={() => setAsking(false)}>×</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** The board's item glyph: a ring with a dot, amber when the item holds up work. */
function Glyph({ tone }: { tone?: 'amber' }) {
  return (
    <svg className={'gl' + (tone ? ' ' + tone : '')} viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.5" /><circle cx="7" cy="7" r="2" fill="currentColor" />
    </svg>
  );
}
