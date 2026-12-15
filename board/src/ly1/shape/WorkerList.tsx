import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import type { BoardState } from '../../../../core/types';
import { poolLine } from './poolLine';

export function WorkerList({ state }: { state: BoardState }) {
  const [open, setOpen] = useState(false);
  const [head, setHead] = useState<HTMLElement | null>(null);
  const line = useRef<HTMLButtonElement>(null);
  const id = useId();
  const pool = poolLine(state);
  const slots = state.poolSlots;
  // Keep both triggers in this column (the phone strip can mount a second copy).
  useLayoutEffect(() => {
    setHead(line.current?.closest('.column')?.querySelector<HTMLElement>('[data-worker-count]') ?? null);
  }, [!!slots?.rows]);
  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) setOpen(false);
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [open]);
  if (!pool || !slots) return null;
  const toggle = { 'aria-controls': id, 'aria-expanded': open, onClick: () => setOpen(v => !v) };
  const summary = <><strong>{pool.count}</strong>{pool.reason && <>: <span>{pool.reason.split(/(\s+)/).map((word, i) =>
    word.includes('-') ? <span key={i}>{word}</span> : word)}</span></>}</>;
  if (!slots.rows) return <p className="kb-group-line kb-pool" data-pool-line="">{summary}</p>;
  return <>
    {head && createPortal(
      <button type="button" className="kb-workers-toggle count" aria-label={`Worker status, ${pool.count}`} {...toggle}>
        {slots.busy}<span className="of"> / {state.pool}</span><ChevronDown size={14} aria-hidden />
      </button>, head)}
    <button ref={line} type="button" className="kb-group-line kb-pool" data-pool-line="" {...toggle}>{summary}</button>
    <ul id={id} hidden={!open} className="kb-workers type-caption" aria-label="Worker status">
      {slots.rows.filter(r => r.status !== 'free').map(r => <li key={r.who}>
        <strong>{r.who}</strong> · {r.status}
        {r.code && <div>{r.code}{r.title && r.title !== r.code && ' · ' + r.title}</div>}
        {r.reason && <div className="text-[var(--color-text-muted)]">{r.reason}</div>}
      </li>)}
      {!!slots.free && <li>{slots.free} free</li>}
    </ul>
  </>;
}
