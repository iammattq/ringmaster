// Watch (T289): a hidden member's screen, read-only, in a panel over the board. It asks the server for the screen
// (GET /api/screen, tmux capture-pane with colours) when it opens and every 3 s while it stays open, never otherwise.
// Esc or a tap outside closes it. It never scrolls sideways (T299): where the box is wide enough (a large screen, in
// the dialog's 6xl width) the text is sized so all the pane's columns (160) fit; where it isn't (the phone), the lines
// wrap. On the laptop, Open terminal attaches a real terminal to it.
import { Button, Modal, RelativeTime } from '@levain/ui-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { onLaptop, openTerminal, screenOf, type Screen } from '../api';
import { cssOf, parseAnsi } from '../ansi';

export const WATCH_MS = 3000;
/** The PM's name in the state's `hidden` and to GET /api/screen (T346; core/board/screen.mjs PM_WATCH). */
export const PM_WATCH = 'PM';
/** The screen's own colours: a terminal's, the same in light and dark. */
const SCREEN = { fg: '#e5e5e5', bg: '#141414' };
/** The screen's text: fitted between these sizes (px); below MIN it wraps at WRAP instead. */
export const FIT = { min: 9, max: 13, wrap: 11 };

/**
 * The text size (px, to 0.1) at which `cols` columns of a monospace font fill `width` px, given one column's width at
 * 1 px (`em`); capped at FIT.max. Null when it would be under FIT.min, or nothing is measured yet: the lines wrap.
 */
export function fitFont(width: number, cols: number, em: number): number | null {
  if (!(width > 0 && cols > 0 && em > 0)) return null;
  const px = Math.floor((width / (cols * em)) * 10) / 10;
  return px < FIT.min ? null : Math.min(px, FIT.max);
}

export function WatchPanel({ member, onClose }: { member: string | null; onClose: () => void }) {
  return (
    <Modal isOpen={!!member} onClose={onClose} size="6xl" title={member ? `${member}'s screen` : undefined}>
      {() => member && <WatchBody member={member} />}
    </Modal>
  );
}

function WatchBody({ member }: { member: string }) {
  const [screen, setScreen] = useState<Screen | null>(null);
  const [term, setTerm] = useState<'' | 'opening' | 'opened' | string>('');
  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout> | undefined;
    const ctl = new AbortController();
    const tick = async () => {
      try { const s = await screenOf(member, ctl.signal); if (!stop) setScreen(s); }
      catch { if (!stop) setScreen(s => (s?.ok ? s : { ok: false, error: "Can't reach the board" })); }
      if (!stop) timer = setTimeout(() => void tick(), WATCH_MS);
    };
    void tick();
    return () => { stop = true; clearTimeout(timer); ctl.abort(); };
  }, [member]);
  const lines = useMemo(() => (screen?.ok ? parseAnsi(screen.text) : []), [screen]);
  // the pane's width in columns: the server's, else the longest line's
  const cols = screen?.ok ? screen.cols ?? Math.max(0, ...lines.map(l => l.reduce((n, r) => n + r.text.length, 0))) : 0;
  const font = useFit(cols);
  const open = async () => {
    setTerm('opening');
    try { const r = await openTerminal(member); setTerm(r.ok ? 'opened' : r.error ?? "Couldn't open a terminal"); }
    catch { setTerm("Couldn't open a terminal"); }
  };
  return (
    <div className="space-y-sm" data-watch={member}>
      <div className="flex flex-wrap items-center justify-between gap-xs">
        <p className="type-caption text-[var(--color-text-muted)]" data-watch-status>
          {!screen ? 'Reading its screen…' : screen.ok ? <>Read-only · refreshed <RelativeTime at={screen.at} /> ago</> : screen.error}
        </p>
        {onLaptop() && (
          <Button size="sm" variant="outline" disabled={term === 'opening'} onClick={() => void open()} data-open-terminal>
            {term === 'opening' ? 'Opening…' : 'Open terminal'}
          </Button>
        )}
      </div>
      {term && term !== 'opening' && (
        <p className="type-caption text-[var(--color-text-muted)]" data-terminal-note>
          {term === 'opened' ? 'Opened in a terminal window. Closing it leaves the member running.' : term}
        </p>
      )}
      {/* its own box scrolls down, never sideways: the text fits its width or the lines wrap */}
      <div className="relative">
        {/* one column's width, measured: 20 of them at 10 px, in the screen's font */}
        <span ref={font.probe} aria-hidden className="pointer-events-none invisible absolute left-0 top-0 whitespace-pre font-mono" style={{ fontSize: 10, fontVariantLigatures: 'none' }}>{'0'.repeat(20)}</span>
        <div ref={font.box} className="max-h-[65dvh] overflow-y-auto overflow-x-hidden rounded-md [scrollbar-gutter:stable]" style={{ background: SCREEN.bg, color: SCREEN.fg }} data-watch-screen data-fit={font.px ?? 'wrap'} tabIndex={0} aria-label={`${member}'s screen`}>
          <pre ref={font.pre} className="m-0 whitespace-pre-wrap break-all p-sm font-mono leading-[1.35]" style={{ fontSize: font.px ?? FIT.wrap, fontVariantLigatures: 'none' }}>
            {lines.map((runs, i) => (
              <div key={i}>{runs.length ? runs.map((r, j) => <span key={j} style={cssOf(r.style, SCREEN)}>{r.text}</span>) : ' '}</div>
            ))}
          </pre>
        </div>
      </div>
    </div>
  );
}

/** The fitted text size for `cols` columns in the screen's box, kept as the box resizes (and once the fonts load). */
function useFit(cols: number) {
  const box = useRef<HTMLDivElement>(null), pre = useRef<HTMLPreElement>(null), probe = useRef<HTMLSpanElement>(null);
  const [px, setPx] = useState<number | null>(null);
  useLayoutEffect(() => {
    const b = box.current, p = pre.current, m = probe.current;
    if (!b || !p || !m) return;
    const measure = () => {
      const cs = getComputedStyle(p);
      // a pixel spare: clientWidth is rounded
      const width = b.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0) - 1;
      setPx(fitFont(width, cols, m.getBoundingClientRect().width / 200));
    };
    measure();
    let live = true;
    void document.fonts?.ready.then(() => { if (live) measure(); });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(b);
    return () => { live = false; ro?.disconnect(); };
  }, [cols]);
  return { box, pre, probe, px };
}
