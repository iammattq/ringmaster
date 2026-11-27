// The worker count (MP1, D-T46-settings): a small settings button at the right end of the In progress head opens a
// popover with the number of members the PM keeps (the pool, eng1…eng<n>, 1–10). A change is saved through the server
// (the `pool` action writes `pool` into the project's .ringmaster/config.json); the PM's next `ringmaster team pick`
// reads it.
//
// The popover is HeadPopover.tsx, anchored to the button's right edge, since the button ends the column's head. On the
// phone the same fields sit in the More menu instead (PoolInline): the pill row has no room for another button.
import { Slider } from '@levain/ui-react';
import { Settings2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { HeadPopover } from './HeadPopover';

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

/** The slider and what it means. */
function PoolFields({ value, change }: { value: number; change: (n: number) => void }) {
  const names = value === 1 ? 'eng1' : `eng1–eng${value}`;
  return (
    <>
      <Slider label="Workers" size="sm" value={value} min={1} max={10} step={1} onChange={n => change(Math.round(n))} showValue showMinMax />
      <p className="type-caption m-0 text-[var(--color-text-muted)]">{names} take new tasks, a fresh conversation each.</p>
    </>
  );
}

/** The phone's: the same fields, in place in the More menu (the pill row has no room for another button beside
 *  In progress's marks); a pending value is saved when the menu closes. */
export function PoolInline({ pool, onSave }: { pool: number; onSave: (n: number) => void }) {
  const { value, change, flush } = usePool(pool, onSave);
  useEffect(() => flush, []);
  return <div data-pool-inline className="flex flex-col gap-2xs"><PoolFields value={value} change={change} /></div>;
}

export function PoolSettings({ pool, onSave }: { pool: number; onSave: (n: number) => void }) {
  const { value, change, flush } = usePool(pool, onSave);
  return (
    <HeadPopover icon={<Settings2 aria-hidden size={16} />} label="Workers" title="Workers" onClose={flush}>
      <PoolFields value={value} change={change} />
    </HeadPopover>
  );
}
