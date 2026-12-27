// The first-feature guide (T960): a slim bar over the board's header, pinned there, so it covers nothing and the words
// about the Claude plan stay in view as a chat scrolls. Four steps, each passed by the real action (guide.ts reads it from
// the board's state), so there is no Next. It starts by itself on a project with no task; elsewhere it is a small link.
import { useLayoutEffect, useRef } from 'react';
import { Button } from '@levain/ui-react';
import type { GuideAt } from '../../guide';

/** A step's words. What the tasks use is said in step 3, before the press: a feature's chat queues work only by Queue on its build guide (T1030). */
export function guideWords(at: GuideAt, first: boolean): { title: string; line: string } {
  if (at.step === 1) return { title: 'Say what you want', line: 'One thing you’d like your project to do, in your own words.' };
  if (at.step === 2) return { title: 'Talk it through', line: at.waiting ? 'The PM is reading what you wrote. Its answer comes in the chat.' : 'Answer the PM, or ask your own question. When it’s clear, ask for a build guide: one page on what you want.' };
  if (at.step === 3) return { title: 'Queue the build guide', line: at.waiting ? 'The PM is writing its tasks.' : 'Read it, change it by saying so, then press Queue. The PM then writes its tasks and starts agents on them, which use your Claude plan.' };
  return { title: first ? 'Your first task is made' : 'Your task is made', line: 'Turn on the bell, and this device tells you when there’s something to look at or decide.' };
}

export function GuideBar({ at, first, narrow, onAdd, onChat, onClose, onHeight }: {
  at: GuideAt; first: boolean; narrow: boolean
  /** step 1's press: the Add window, on Feature */ onAdd: () => void
  /** shows the feature's chat; absent while it is in view */ onChat?: () => void
  onClose: () => void
  /** the bar's height, and 0 as it goes: what is pinned under it moves down by it */ onHeight: (px: number) => void
}) {
  const box = useRef<HTMLElement>(null), tell = useRef(onHeight);
  tell.current = onHeight;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const set = () => tell.current(el.offsetHeight);
    set();
    const seen = new ResizeObserver(set);
    seen.observe(el);
    return () => { seen.disconnect(); tell.current(0); };
  }, []);
  const { title, line } = guideWords(at, first);
  const act = at.step === 1 ? { label: 'Add a feature', go: onAdd } : at.step < 4 && onChat ? { label: 'Show the chat', go: onChat } : null;
  return (
    <section ref={box} aria-label="First feature guide" data-guide={at.step} data-phone={narrow || undefined} className="rm-guide">
      <span className="rm-guide-n type-caption tabular-nums">{at.step} of 4</span>
      <div role="status" className="rm-guide-words">
        <p className="type-label-sm m-0">{title}</p>
        <p className="type-caption m-0 text-[var(--color-text-muted)]">{line}</p>
      </div>
      <span className="rm-guide-acts">
        {act && <Button size="sm" variant="outline" data-guide-act="" onClick={act.go}>{act.label}</Button>}
        <Button size="sm" variant="ghost" data-guide-close="" onClick={onClose}>{at.step === 4 ? 'Done' : 'Close'}</Button>
      </span>
    </section>
  );
}

/** The guide, not started: a small link at the end of Ideas' switch row. */
export function GuideLink({ onStart }: { onStart: () => void }) {
  return <button type="button" data-guide-link="" onClick={onStart} className="rm-guide-link type-caption">Feature guide</button>;
}
