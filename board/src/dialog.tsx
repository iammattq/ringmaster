// Every dialog fits the screen (T87; ly1/board.css, "every dialog fits the screen"): a dialog's body goes in a
// DialogBody, which gives way and scrolls between the header and the actions. Once it scrolls it says so (data-scrolls:
// a hairline above and below) and takes a keyboard stop, so it can be scrolled without a pointer.
import { useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';

export function DialogBody({ children, className = 'space-y-sm', ...rest }: { children: ReactNode; className?: string } & HTMLAttributes<HTMLDivElement> & Record<`data-${string}`, unknown>) {
  const box = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const check = () => setScrolls(el.scrollHeight > el.clientHeight + 1);
    const ro = new ResizeObserver(check);
    ro.observe(el);
    for (const c of Array.from(el.children)) ro.observe(c);
    check();
    return () => ro.disconnect();
  });
  return (
    <div ref={box} data-dialog-scroll data-scrolls={scrolls || undefined} tabIndex={scrolls ? 0 : undefined} className={className} {...rest}>
      {children}
    </div>
  );
}
