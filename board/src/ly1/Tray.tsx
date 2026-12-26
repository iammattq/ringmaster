// The approvals tray (T1011; its rules are stack/tray.ts): what waits for the designer's key, each in full (the question,
// the very words, a merge's branch and commit), a Take out on each, and one button that sends them all with one touch.
// While any waits, a round green button stands beside the + (T1033); it opens them in a panel over the buttons, closed by
// its X, Escape, the button again or a press outside. The list scrolls inside, with an arrow over its faded edge while there
// is more below; the button and what a reload does stay in view. A line about something that wasn't sent or couldn't come
// in shows by itself with the panel closed, and stays when the tray is empty until it is dismissed.
import { Button } from '@levain/ui-react';
import { recipe } from '@levain/tokens';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Check, ChevronDown, GitMerge, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { linesIn, placesIn, TRAY_MAX, type TrayEntry, type TrayView } from '../stack/tray';
import { stays } from '../windows';

const faint = 'text-[var(--color-text-faint)]';

/** One press: its lines as the key signs them, and any answer that goes with it and needs no key (a pair's look). */
function Row({ e, busy, stale, onTake }: { e: TrayEntry; busy: boolean; stale?: string; onTake: () => void }) {
  const pictures = (id: string) => { const n = e.answers.find(a => a.id === id)?.images?.length; return n ? <p className={'type-caption m-0 ' + faint}>With {n === 1 ? '1 image' : `${n} images`}</p> : null; };
  const beside = e.answers.filter(a => !e.lines.some(l => l.id === a.id));
  return (
    <li className="tray-row" data-tray-item={e.key} data-stale={stale ? '' : undefined}>
      {e.lines.map((l, i) => (
        <div key={l.id} className="tray-line">
          <p className="type-body-sm m-0 font-semibold!">{l.title ?? l.id}</p>
          {i === 0 && <Button size="sm" variant="ghost" disabled={busy} onClick={onTake} aria-label={`Take out ${e.lines.map(x => x.title ?? x.id).join(', ')}`}>Take out</Button>}
          <p className="type-body-sm m-0 whitespace-pre-wrap"><span data-tray-words>“{l.words}”</span> <span className={'type-caption whitespace-nowrap ' + faint}>on {l.id}</span></p>
          {pictures(l.id)}
          {e.commands?.[l.id]?.map((c, k) => <pre key={k} className="type-code m-0 whitespace-pre-wrap [overflow-wrap:anywhere]" data-tray-command>{c}</pre>)}
          {l.branch && <p className="type-code m-0 flex gap-3xs text-[var(--color-text-muted)]"><GitMerge size={13} aria-hidden className="mt-[3px] shrink-0" /><span className="min-w-0">{l.branch}{l.head && <> <span className="whitespace-nowrap" title={l.head}>at {l.head.slice(0, 12)}</span></>}</span></p>}
        </div>
      ))}
      {beside.map(a => <div key={a.id}><p className={'type-caption m-0 whitespace-pre-wrap ' + faint}>Goes with it: “{a.text}” on {a.id}</p>{pictures(a.id)}</div>)}
      {stale && <p className="type-body-sm m-0 font-semibold!">{stale}. This one won’t be sent.</p>}
    </li>
  );
}

/** The list, and whether any of it is below its edge: one touch signs all of it, so a line out of sight has to be known of. */
function List({ entries, busy, stale, onTake }: { entries: readonly TrayEntry[]; busy: boolean; stale: TrayView['stale']; onTake: (key: string) => void }) {
  const box = useRef<HTMLUListElement>(null), [more, setMore] = useState(false);
  const check = () => { const el = box.current; if (el) setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 1); };
  useEffect(() => {
    check();
    if (!box.current || typeof ResizeObserver === 'undefined') return;
    const seen = new ResizeObserver(check);
    for (const el of [box.current, ...box.current.children]) seen.observe(el);
    return () => seen.disconnect();
  }, [entries]);
  return (
    <div className="tray-scroll">
      <ul ref={box} className="tray-list" onScroll={check}>{entries.map(e => <Row key={e.key} e={e} busy={busy} stale={stale[e.key]} onTake={() => onTake(e.key)} />)}</ul>
      <div className="tray-more" data-more={more} aria-hidden><ChevronDown size={20} /></div>
    </div>
  );
}

/** What stands beside the button, for the keyboard once it has gone: For you's bar on the phone, else the +. */
const beside = () => document.querySelector<HTMLElement>('.fy-bar:not(:disabled)') ?? document.querySelector<HTMLElement>('[data-fab-menu] button');

export function Tray({ view, onTake, onSend, onHush, onPointed }: { view: TrayView; onTake: (key: string) => void; onSend: () => Promise<void>; onHush: () => void; onPointed: () => void }) {
  const reduce = useReducedMotion(), id = useId();
  const [open, setOpen] = useState(false);
  const { entries, notes, sending, stale, pointed } = view, n = linesIn(entries).length, going = placesIn(view), shown = open && n > 0;
  const heading = `${going === 1 ? '1 approval waits' : `${going || 'No'} approvals wait`} for your key`;
  const box = useRef<HTMLElement>(null), fab = useRef<HTMLButtonElement>(null), refocus = useRef<number | null>(null), pressed = useRef(false);
  const takes = () => [...(box.current?.querySelectorAll<HTMLElement>('.tray-row .tray-line > span button') ?? [])];
  const close = () => { setOpen(false); fab.current?.focus({ preventScroll: true }); };
  const press = () => { if (shown) return close(); pressed.current = true; setOpen(true); };
  // the keyboard goes in with a press of the button; the next approval finds the panel closed
  useEffect(() => { if (shown && pressed.current) box.current?.focus({ preventScroll: true }); pressed.current = false; }, [shown]);
  useEffect(() => { if (open && !n) setOpen(false); }, [open, n]);
  useEffect(() => {
    if (!shown) return;
    // a press outside: the list needs a response, so it stays, and nothing under it is pressed (windows.ts, T1052)
    const away = (e: PointerEvent) => { if (![box, fab].some(r => r.current?.contains(e.target as Node))) stays('approvals', e); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [shown]);
  // a Take out goes with its row, and the button is off while it sends: the next one, the list's button or its X has the
  // keyboard then, and what stands beside the tray once it is empty
  const take = (key: string) => { refocus.current = entries.findIndex(e => e.key === key); onTake(key); };
  const send = () => { box.current?.focus({ preventScroll: true }); refocus.current = -1; void onSend(); };
  const hush = () => { (shown ? box.current : n ? fab.current : beside())?.focus({ preventScroll: true }); onHush(); };
  useEffect(() => {
    if (sending || refocus.current === null) return;
    const i = refocus.current, on = document.activeElement;
    refocus.current = null;
    // the designer has gone on to something else meanwhile; the green button goes with the last one, so it doesn't count then
    if (on && on !== document.body && !box.current?.contains(on) && (n || on !== fab.current)) return;
    const to = !n ? (notes.length ? box.current : beside()) : !shown ? fab.current : i >= 0 ? takes()[Math.min(i, entries.length - 1)] : box.current?.querySelector<HTMLElement>('.tray-foot button:not(:disabled)');
    (to ?? box.current?.querySelector<HTMLElement>('.tray-x'))?.focus({ preventScroll: !n });
  }, [sending, entries]); // eslint-disable-line react-hooks/exhaustive-deps -- once what was pressed has gone through
  useEffect(() => {
    if (!pointed) return;
    if (!open) return setOpen(true);
    takes()[entries.findIndex(e => e.key === pointed.key)]?.focus();
    onPointed();
  }, [pointed, open]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each link
  // said for one that came from a full card, which has no line of its own; always there, so a screen reader hears it change
  const was = useRef(0), [said, setSaid] = useState('');
  useEffect(() => { if (n !== was.current) setSaid(n > was.current ? `Added to the tray: ${going} of ${TRAY_MAX} wait for your key` : ''); was.current = n; }, [n]); // eslint-disable-line react-hooks/exhaustive-deps -- for one that comes in, not for one that turns stale
  // Reduce Motion: each fades in place
  const from = (scale: number) => ({ opacity: 0, scale: reduce ? 1 : scale }), leave = { opacity: 0, transition: recipe.contentOut };
  // the panel takes no press while it fades: Approve is for a list that is there
  return (
    <>
    <p className="sr-only" role="status" data-tray-said>{said}</p>
    <p className="sr-only" role="status" data-tray-told>{notes.join(' ')}</p>
    <AnimatePresence>
      {n > 0 && (
        <motion.div key="button" className="tray-fab" initial={from(0.6)} animate={{ opacity: 1, scale: 1, transition: { ...recipe.settle, opacity: recipe.contentIn } }} exit={leave}>
          <button ref={fab} type="button" aria-label={heading} aria-expanded={shown} aria-controls={shown ? id : undefined} onClick={press}
            onKeyDown={e => { if (e.key === 'Escape' && shown) { e.preventDefault(); e.stopPropagation(); close(); } }}><Check size={24} aria-hidden /></button>
        </motion.div>
      )}
      {(shown || notes.length > 0) && (
        <motion.section key="tray" ref={box} id={id} tabIndex={-1} className="tray" aria-label={shown ? heading : 'About your approvals'} data-tray={n} data-open={shown}
          onKeyDown={e => { if (e.key === 'Escape' && shown) { e.preventDefault(); e.stopPropagation(); close(); } }}
          initial={from(shown ? 0.85 : 0.96)} animate={{ opacity: 1, scale: 1, pointerEvents: 'auto', transition: recipe.contentIn }} exit={{ ...leave, pointerEvents: 'none' }}>
          {shown && (
            <div className="tray-head">
              <h2 className="type-body-sm m-0 min-w-0 font-semibold!">{heading}</h2>
              <span className={'type-caption ml-auto whitespace-nowrap tabular-nums ' + faint}>{going} of {TRAY_MAX}</span>
              <button type="button" className="tray-x" aria-label="Close" onClick={close}><X size={18} aria-hidden /></button>
            </div>
          )}
          {notes.length > 0 && (
            <div className="tray-notes">
              <div className="min-w-0 flex-1 space-y-2xs">{notes.map((t, i) => <p key={i} className="type-body-sm m-0">{t}</p>)}</div>
              <button type="button" className="notice-x" aria-label="Dismiss" onClick={hush}><X size={14} /></button>
            </div>
          )}
          {shown && <>
            <List entries={entries} busy={sending} stale={stale} onTake={take} />
            <div className="tray-foot">
              <Button variant="primary" fullWidth onClick={send} disabled={sending || !going} loading={sending}>{going === 1 ? 'Approve it' : going === n ? `Approve all ${n}` : `Approve ${going}`} with one touch</Button>
              <p className={'type-caption m-0 ' + faint}>Kept only in this open page: a reload empties it.</p>
            </div>
          </>}
        </motion.section>
      )}
    </AnimatePresence>
    </>
  );
}
