// T158: a debug readout for the phone column strip, only with ?debug=strip in the URL. It reads levain's ColumnStrip by its
// data attributes ([data-strip], [data-rail]) and never styles, wraps or changes it (T149's rule). No flag, no panel.
import { useEffect, useRef } from 'react';

const num = (n: number | undefined) => (n === undefined ? '-' : String(Math.round(n * 100) / 100));
const tag = (el: Element | null) => (el ? `${el.tagName.toLowerCase()} ${[...el.attributes].map((a) => `${a.name}=${a.value}`).join(' ')}`.slice(0, 40) : '-');

export const stripDebugOn = (search: string) => new URLSearchParams(search).get('debug') === 'strip';

export type Rest = { left: number; page: string };

const inStrip = (t: EventTarget | null) => !!(t as Element | null)?.closest?.('[data-strip]');

/** the last 6 scroll-end values of the strip: only scrolls on the strip (or inside it) count, a column's or the page's don't */
export function restLog(doc: Document, win: Window) {
  const rests: Rest[] = [];
  let timer = 0;
  const rest = () => {
    win.clearTimeout(timer);
    const s = doc.querySelector<HTMLElement>('[data-strip]');
    if (!s) return;
    rests.push({ left: s.scrollLeft, page: s.clientWidth ? (s.scrollLeft / s.clientWidth).toFixed(3) : '-' });
    if (rests.length > 6) rests.shift();
  };
  return {
    rests,
    onScroll: (e: Event) => { if (!inStrip(e.target)) return; win.clearTimeout(timer); timer = win.setTimeout(rest, 150); },
    onScrollEnd: (e: Event) => { if (inStrip(e.target)) rest(); },
    stop: () => win.clearTimeout(timer),
  };
}
export const FIELDS = ['offsetHeight', 'clientHeight', 'scrollLeft', 'scrollTop', 'clientWidth', 'scrollWidth', 'page', 'rail', 'innerHeight', 'visualViewport', 'root', 'touch', 'rests', 'scrollY', 'scrollHeight', 'rm-top', 'header', 'picker', 'standalone'] as const;

/** the panel's text from the live page: pure reads, `touched` is the element under the last touchstart */
export function readStrip(doc: Document, win: Window, root: Element | null, touched: Element | null, rests: Rest[]): string {
  const strip = doc.querySelector<HTMLElement>('[data-strip]');
  const rail = doc.querySelector<HTMLElement>('[data-rail]');
  const page = strip && strip.clientWidth ? (strip.scrollLeft / strip.clientWidth).toFixed(3) : '-';
  const head = doc.querySelector('#root header');
  const header = head?.getBoundingClientRect();
  const picker = doc.querySelector('#root header .switcher')?.getBoundingClientRect();
  return [
    `offsetHeight ${num(strip?.offsetHeight)}  clientHeight ${num(strip?.clientHeight)}`,
    `scrollLeft ${num(strip?.scrollLeft)}  scrollTop ${num(strip?.scrollTop)}`,
    `clientWidth ${num(strip?.clientWidth)}  scrollWidth ${num(strip?.scrollWidth)}`,
    `page ${page}`,
    `rail ${rail ? win.getComputedStyle(rail).transform : '-'}`,
    `innerHeight ${win.innerHeight}  visualViewport ${num(win.visualViewport?.height)}`,
    `root ${num(root?.getBoundingClientRect().height)}`,
    `in-strip ${touched ? String(!!touched.closest('[data-strip]')) : '-'}  touch ${tag(touched)}`,
    `rests ${rests.map((r) => `${num(r.left)}/${r.page}`).join(' ') || '-'}`,
    // T161: the page's own scroll and the phone's top, for the band under the status bar (rm-top is the header's
    // padding, which is --rm-top resolved to px)
    `scrollY ${num(win.scrollY)}  scrollHeight ${num(doc.documentElement?.scrollHeight)}`,
    `rm-top ${head ? win.getComputedStyle(head).paddingTop : '-'}  standalone ${String(win.matchMedia('(display-mode: standalone)').matches)}`,
    `header ${header ? `top ${num(header.top)} bottom ${num(header.bottom)}` : '-'}  picker top ${picker ? num(picker.top) : '-'}`,
  ].join('\n');
}

export function StripDebug({ search }: { search?: string }) {
  const on = stripDebugOn(search ?? (typeof window === 'undefined' ? '' : window.location.search));
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (!on || !box.current) return;
    const el = box.current;
    const log = restLog(document, window);
    const { rests } = log;
    let touched: Element | null = null;
    let raf = 0;
    const onTouch = (e: TouchEvent) => { const t = e.touches[0]; if (t) touched = document.elementFromPoint(t.clientX, t.clientY); };
    const tick = () => { el.textContent = readStrip(document, window, el.parentElement, touched, rests); raf = requestAnimationFrame(tick); };
    document.addEventListener('scroll', log.onScroll, { capture: true, passive: true });
    document.addEventListener('scrollend', log.onScrollEnd, { capture: true });
    document.addEventListener('touchstart', onTouch, { capture: true, passive: true });
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf); log.stop();
      document.removeEventListener('scroll', log.onScroll, true);
      document.removeEventListener('scrollend', log.onScrollEnd, true);
      document.removeEventListener('touchstart', onTouch, true);
    };
  }, [on]);
  if (!on) return null;
  return (
    <pre ref={box} data-strip-debug aria-hidden
      style={{ position: 'fixed', left: 0, right: 0, top: 'env(safe-area-inset-top, 0px)', zIndex: 100, margin: 0, padding: '2px 6px', pointerEvents: 'none', font: '10px/1.3 ui-monospace, monospace', background: 'rgba(0,0,0,.75)', color: '#7f7', whiteSpace: 'pre-wrap' }}>
      {FIELDS.join(' ')}
    </pre>
  );
}
