// The worker count (MP1, D-T46-settings): a small settings button at the right end of the In progress head opens a
// popover with the number of members the PM keeps (the pool, eng1…eng<n>, 1–10). A change is saved through the server
// (the `pool` action writes `pool` into the project's .ringmaster/config.json); the PM's next `ringmaster team pick`
// reads it.
//
// The popover is HeadPopover.tsx, anchored to the button's right edge, since the button ends the column's head, on
// the phone too (T109).
//
// The PM's panel has them too (T856, PoolRow): a "Workers 7 · Claude" row under the PM's head.
import { Popover, Slider } from '@levain/ui-react';
import { ChevronDown, Settings2 } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ComponentPropsWithRef } from 'react';
import type { Harnesses, PmHarness, WorkerHarness } from '../../../core/types';
import { defaultTaskPick } from './AddMenu';
import { HeadPopover } from './HeadPopover';
import { closes } from '../windows';

const HARNESS_OPTIONS: readonly { id: WorkerHarness; label: string }[] = [
  { id: 'pm', label: 'Match PM' },
  { id: 'claude', label: 'Claude' },
  { id: 'agy', label: 'Gemini' },
  { id: 'codex', label: 'Codex' },
];

function harnessNote(workerHarness: WorkerHarness, pmHarness?: PmHarness): string {
  if (workerHarness === 'claude') return 'New workers use Claude unless a card picks another.';
  if (workerHarness === 'agy') return 'New workers use Gemini unless a card picks another.';
  if (workerHarness === 'codex') return 'New workers use Codex unless a card picks another.';
  if (pmHarness === 'agy') return 'New workers use Gemini (matches PM).';
  if (pmHarness === 'codex') return 'New workers use Claude (Codex PM falls back to Claude).';
  return 'New workers use Claude (matches PM).';
}

export interface PoolHarnessProps {
  workerHarness?: WorkerHarness;
  onSaveHarness?: (h: WorkerHarness) => void;
  harnesses?: Harnesses;
  pmHarness?: PmHarness;
}

/** How long the slider rests before its value is saved (a drag passes through every number on the way). */
const SAVE_MS = 400;

/** The count being set: shown at once, saved once the slider rests (SAVE_MS), or at once by `flush` (on close). */
function usePool(pool: number, onSave: (n: number) => void) {
  const [value, setValue] = useState(pool);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // the board's value, when it changes elsewhere (another page, the config by hand), while nothing is pending here
  useEffect(() => { if (!timer.current) setValue(pool); }, [pool]);
  const change = (n: number) => {
    setValue(n);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = undefined; if (n !== pool) onSave(n); }, SAVE_MS);
  };
  // a pending value is saved when the popover closes, not dropped
  const latest = useRef({ value, pool, onSave });
  latest.current = { value, pool, onSave };
  const flush = () => {
    if (!timer.current) return;
    clearTimeout(timer.current); timer.current = undefined;
    const l = latest.current;
    if (l.value !== l.pool) l.onSave(l.value);
  };
  return { value, change, flush };
}

/** The slider, default worker harness (T414), and what they mean. */
function PoolFields({ value, change, workerHarness = 'pm', onSaveHarness, harnesses, pmHarness }: { value: number; change: (n: number) => void } & PoolHarnessProps) {
  const names = value === 1 ? 'eng1' : `eng1–eng${value}`;
  return (
    <>
      <Slider label="Workers" size="sm" value={value} min={1} max={10} step={1} onChange={n => change(Math.round(n))} showValue showMinMax />
      <p className="type-caption m-0 text-[var(--color-text-muted)]">{names} take new tasks, a fresh conversation each.</p>
      {onSaveHarness && (
        <div className="mt-xs space-y-2xs border-t border-[var(--color-border-subtle)] pt-xs" role="group" aria-label="Default harness" data-worker-harness-group="">
          <div className="type-caption font-medium text-[var(--color-text-muted)]">Default harness</div>
          <div className="grid grid-cols-2 gap-1">
            {HARNESS_OPTIONS.map(o => {
              const selected = workerHarness === o.id;
              const disabled = o.id !== 'pm' && !!harnesses && !harnesses[o.id];
              return (
                <button
                  key={o.id}
                  type="button"
                  disabled={disabled}
                  aria-pressed={selected}
                  data-worker-harness={o.id}
                  title={disabled ? `${o.label} is not installed` : undefined}
                  onClick={() => { if (!selected && !disabled) onSaveHarness(o.id); }}
                  className={
                    'type-caption h-7 rounded-[var(--radius-md)] px-1.5 text-center whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)] ' +
                    (disabled
                      ? 'cursor-not-allowed border border-[var(--color-border-subtle)] text-[var(--color-text-disabled)] opacity-50'
                      : selected
                        ? 'cursor-pointer bg-[var(--color-text-emphasis)] font-medium text-[var(--color-surface-canvas)]!'
                        : 'cursor-pointer border border-[var(--color-border-subtle)] bg-[var(--color-surface-canvas)] text-[var(--color-text-muted)] hover:bg-[var(--color-state-hover)] hover:text-[var(--color-text-default)]')
                  }
                >
                  {o.label}
                </button>
              );
            })}
          </div>
          <p className="type-caption m-0 text-[var(--color-text-muted)]">{harnessNote(workerHarness, pmHarness)}</p>
        </div>
      )}
    </>
  );
}

/** The phone's: the same fields, in place in the More menu (the pill row has no room for another button beside
 *  In progress's marks); a pending value is saved when the menu closes. */
export function PoolInline({ pool, onSave, ...harnessProps }: { pool: number; onSave: (n: number) => void } & PoolHarnessProps) {
  const { value, change, flush } = usePool(pool, onSave);
  useEffect(() => flush, []);
  return <div data-pool-inline className="flex flex-col gap-2xs"><PoolFields value={value} change={change} {...harnessProps} /></div>;
}

export function PoolSettings({ pool, onSave, ...harnessProps }: { pool: number; onSave: (n: number) => void } & PoolHarnessProps) {
  const { value, change, flush } = usePool(pool, onSave);
  return (
    <HeadPopover icon={<Settings2 aria-hidden size={16} />} label="Workers" title="Workers" onClose={flush}>
      <PoolFields value={value} change={change} {...harnessProps} />
    </HeadPopover>
  );
}

/** The PM panel's row (T856): the count and the harness new workers get (Match PM reads as the one it matches), a button
 *  for the same fields. On a computer they open in levain's Popover, as the PM's harness picker above it does (over the
 *  panel, which would clip HeadPopover's); in the phone's sheet they open in place, under the row. */
export function PoolRow({ pool, onSave, narrow, ...harnessProps }: { pool: number; onSave: (n: number) => void; narrow: boolean } & PoolHarnessProps) {
  const { value, change, flush } = usePool(pool, onSave);
  // the panel closing on a pending value saves it
  useEffect(() => flush, []);
  const [open, setOpen] = useState(false);
  const id = useId();
  const { agent } = defaultTaskPick(null, { harness: harnessProps.pmHarness ?? 'claude' }, harnessProps.workerHarness);
  const row = (props: ComponentPropsWithRef<'button'>) => (
    <button type="button" className="pm-workers" data-pool-row="" {...props}>
      <span>Workers</span>{' '}
      <span className="pm-workers-now">{value} · {HARNESS_OPTIONS.find(o => o.id === agent)?.label}</span>
      <ChevronDown aria-hidden size={12} />
    </button>
  );
  const fields = <PoolFields value={value} change={change} {...harnessProps} />;
  if (narrow) {
    return (
      <div className="pm-workers-wrap">
        {row({ 'aria-expanded': open, 'aria-controls': open ? id : undefined, onClick: () => setOpen(o => !o) })}
        {open && <div id={id} role="group" aria-label="Workers" className="pm-workers-fields" data-pool-fields="">{fields}</div>}
      </div>
    );
  }
  return (
    <div className="pm-workers-wrap">
      <Popover label="Workers" align="end" alignOffset={-8} className="flex w-60 flex-col gap-2 p-3" onOpenChange={closes('workers', o => { if (!o) flush(); })} data-pool-fields="" trigger={row}>
        {fields}
      </Popover>
    </div>
  );
}
