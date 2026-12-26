// T111: a dialog's image thumbnail. On a desktop browser it is a link that opens the full image in a new tab, as
// before. In the Home Screen app (standalone: no tabs, so a link replaced the board with the bare image and no way
// back) and at phone widths it opens the image in a viewer over the open dialog instead, and closing it goes back.
// - T175: the viewer is levain's ImageViewer (v0.12.0): the image on a solid scrim (D-T175scrim) with no backdrop blur, zoomed by the
//   image itself (pinch, double tap, wheel, + and -), never the page; a ✕, Escape or a tap off the image closes it.
//   Its Modal moves focus in, gives it back, and answers Escape only as the top dialog, so the dialog under it stays.
//   `compare` (a look's Before and After, D-T175compare; Reference and After for a copied design, T242) opens the pair
//   in levain's slider instead. T242: a look shows only its After thumbnail, so a thumbnail with a pair opens the
//   board's viewer on a desktop browser too: a link to the After alone would leave no way to the Before.
// - T217: only when the two overlap: the same aspect ratio within 2% (`overlaps`). A pair that doesn't (L-T208: a whole
//   board against a wide strip of frames) opens side by side from the phone width up, stacked below it, each with its
//   label above it; a tap on one opens it alone, full size, and closing that goes back to the pair. levain's
//   ImageViewer has no such view, so the board builds it from levain's Modal and Button (a gap on levain's list).
//   The slider's labels sit below the image, never on it (board.css, "T217").
// - T227: the side-by-side pair zooms by itself (PairZoom.tsx: pinch, pan, double tap), as levain's viewer zooms one
//   image; it had no zoom, so a pinch did nothing in the Home Screen app and zoomed the whole page in a Safari tab.
// - Closing puts focus back on the thumbnail without scrolling, so the dialog underneath is where it was.
// - The viewer stays open through a rule that flips while it's open (a phone turned to landscape: the board remounts
//   the dialog in its desktop layout); the rule applies at the next tap. Its open image is kept outside the thumbnail.
// - One viewer at a time, the thumbnail tapped owns it; no download, share, route or history entry.
import { Button, ImageViewer, Modal, type ImageCompareImage } from '@levain/ui-react';
import { X } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { PairZoom } from './PairZoom';
import { closes } from './windows';

/** The Home Screen app, and phone widths (the board's narrow layout, Board.tsx). */
export const STANDALONE = '(display-mode: standalone)';
export const PHONE = '(max-width: 767px)';

/** Whether a thumbnail opens in the board: standalone (the media query, or iOS's navigator.standalone) or a phone width. */
export function opensInBoard(matches: (query: string) => boolean, iosStandalone = false): boolean {
  return iosStandalone || matches(STANDALONE) || matches(PHONE);
}

const read = () => opensInBoard(q => window.matchMedia(q).matches, (navigator as { standalone?: boolean }).standalone === true);
const subscribe = (change: () => void) => {
  const lists = [STANDALONE, PHONE].map(q => window.matchMedia(q));
  lists.forEach(l => l.addEventListener('change', change));
  return () => lists.forEach(l => l.removeEventListener('change', change));
};
/** opensInBoard for this window, kept current as it resizes; false off the page (a desktop's link). */
export const useOpensInBoard = () => useSyncExternalStore(subscribe, read, () => false);

/** Whether the thumbnail is the link: only when the rule says so and its viewer isn't open. A rule that flips while
 *  the viewer is open (a phone turned to landscape, past the phone width) keeps the viewer and its button; the rule
 *  applies at the next tap. */
export const asLink = (opens: boolean, open: boolean) => !opens && !open;

/**
 * Which image's viewer is open, kept outside the thumbnail: turning a phone past the phone width swaps the board's
 * phone layout for the desktop one (Board.tsx), which mounts the open dialog afresh, thumbnail and all. The new
 * thumbnail reads the viewer as still open. When the last thumbnail of the open image unmounts and none comes back by
 * the next task (the dialog closed, the item gone), the viewer is closed, so it can't spring open later.
 */
export function viewerStore(later: (f: () => void) => void = f => setTimeout(f)) {
  let shown: string | null = null;
  const subs = new Set<() => void>(), mounted = new Map<string, number>();
  const set = (src: string | null) => { shown = src; subs.forEach(f => f()); };
  return {
    shown: () => shown,
    open: (src: string) => set(src),
    close: () => set(null),
    subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
    /** A thumbnail of `src` mounts; the function it returns, its unmount. */
    mount: (src: string) => {
      mounted.set(src, (mounted.get(src) ?? 0) + 1);
      return () => {
        mounted.set(src, (mounted.get(src) ?? 1) - 1);
        later(() => { if (shown === src && !mounted.get(src)) set(null); });
      };
    },
  };
}
const viewer = viewerStore();
/** How each pair's viewer opened: chosen at the tap and kept, so sizes landing while it's open (or closing) never swap
 *  the slider for side by side mid-view. Kept outside the thumbnail, as the open image is (a layout swap remounts it). */
const views = new Map<string, 'slider' | 'apart'>();

/** An image's natural size, px. */
export type Size = { w: number; h: number };
/** How far two aspect ratios may differ and still lay over each other in the slider: 2% of the wider one. */
export const RATIO_TOLERANCE = 0.02;
/** Whether two images overlap: both sizes known and their aspect ratios within RATIO_TOLERANCE. */
export function overlaps(a: Size | null | undefined, b: Size | null | undefined, tolerance = RATIO_TOLERANCE): boolean {
  if (!a || !b || !a.w || !a.h || !b.w || !b.h) return false;
  const ra = a.w / a.h, rb = b.w / b.h;
  return Math.abs(ra - rb) / Math.max(ra, rb) <= tolerance;
}
/** How a pair opens: the slider when they overlap, otherwise side by side (a size not known yet, or broken, too). */
export const pairView = (a: Size | null | undefined, b: Size | null | undefined): 'slider' | 'apart' => (overlaps(a, b) ? 'slider' : 'apart');

/** The natural sizes of `srcs`, loaded as soon as they're asked for (null: not loaded, or broken). */
function useSizes(srcs: string[]): (Size | null)[] {
  const key = srcs.join('\n');
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  useEffect(() => {
    if (!key) return;
    let live = true;
    for (const src of key.split('\n')) {
      const img = new Image();
      img.onload = () => { if (live) setSizes(s => ({ ...s, [src]: { w: img.naturalWidth, h: img.naturalHeight } })); };
      img.src = src;
    }
    return () => { live = false; };
  }, [key]);
  return srcs.map(s => sizes[s] ?? null);
}

/**
 * A pair that doesn't overlap (T217): each image whole with its label above it, side by side from the phone width up
 * (768, Board.tsx's), stacked and scrolling below it. `onOpen`: a tap on an image (it opens alone, full size).
 */
export function PairApart({ pair, onOpen }: { pair: [ImageCompareImage, ImageCompareImage]; onOpen: (i: ImageCompareImage) => void }) {
  return (
    <div data-pair-apart="" className="grid w-full grid-cols-1 content-start items-start gap-md md:grid-cols-2 md:content-center">
      {pair.map((i, n) => (
        // the figure is as wide as its image, centred in its column, so the label starts at the image's left edge
        <figure key={i.src} data-pair-image="" className="m-0 flex min-w-0 max-w-full flex-col items-start gap-2xs justify-self-center">
          {/* a chip like the slider's labels (levain's LABEL_CHIP): inverted, so it reads on the near-black scrim in both themes;
              the text colour on the inner span, as .type-caption's own colour beats a text utility on the same element */}
          <figcaption className="type-caption rounded-full bg-[var(--color-surface-inverted)] px-2xs py-3xs shadow-[var(--elevation-1)]">
            <span className="text-[var(--color-text-inverted)]">{i.label}</span>
          </figcaption>
          <button type="button" aria-label={`View ${i.label} alone`} data-pair-index={n} onClick={() => onOpen(i)} className="block max-w-full cursor-zoom-in">
            <img src={i.src} alt={i.label} draggable={false}
              className="block h-auto max-w-full rounded-[var(--radius-md)] border border-[var(--color-border-subtle)] md:max-h-[calc(100dvh-8rem)]" />
          </button>
        </figure>
      ))}
    </div>
  );
}

/** PairApart in a full-screen viewer on levain's solid scrim, with levain's ✕; a tap off the images closes it. */
function PairViewer({ open, onClose, pair }: { open: boolean; onClose: () => void; pair: [ImageCompareImage, ImageCompareImage] }) {
  const [alone, setAlone] = useState<ImageCompareImage | null>(null);
  // closed, or opened again: the pair, never an image alone left over from before. Reset in the render that sees the
  // change, not in an effect, so a reopened pair never commits with the alone viewer open (T227 review 2)
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) { setWasOpen(open); setAlone(null); }
  // levain's Modal keeps PairZoom's last props through its exit, so a tap's open landing after the close is dropped here
  const openRef = useRef(open);
  openRef.current = open;
  return (
    <>
      <Modal isOpen={open} onClose={closes('image', onClose)} scrim="solid" bare label={`${pair[0].label} and ${pair[1].label}`}>
        {close => (
          // a tap on an image, its label or the gap between them is on the image; only the scrim around them closes.
          // T227: the pair zooms and pans by itself (PairZoom); the pan is the stack's scroll too
          <div data-pair-viewer="" onClick={e => { if (!(e.target as Element).closest('button, [data-pair-image]')) close(); }}
            className="absolute inset-0">
            <PairZoom onOpen={b => { if (openRef.current) setAlone(pair[Number(b.getAttribute('data-pair-index'))] ?? null); }}>
              <div className="flex min-h-full w-full"
                style={{ padding: 'calc(max(var(--safe-top), 1rem) + 3rem) max(var(--safe-right), 1rem) max(var(--safe-bottom), 1rem) max(var(--safe-left), 1rem)' }}>
                <PairApart pair={pair} onOpen={setAlone} />
              </div>
            </PairZoom>
            <Button variant="secondary" size="icon" aria-label="Close" onClick={close}
              className="fixed right-[max(var(--safe-right),var(--spacing-xs))] top-[max(var(--safe-top),var(--spacing-xs))] z-10 size-11 rounded-full">
              <X className="h-5 w-5" aria-hidden="true" />
            </Button>
          </div>
        )}
      </Modal>
      <ImageViewer open={open && !!alone} onClose={closes('image', () => setAlone(null))} src={alone?.src ?? ''} alt={alone?.label ?? ''} />
    </>
  );
}

/**
 * A thumbnail: `children` is what shows (the image, its label). `inBoard` (default: useOpensInBoard) picks the viewer
 * over the link. `compare`: the viewer shows this before/after pair, not the one image: in levain's slider when the two
 * overlap, otherwise side by side (T217, PairViewer); always in the board's viewer, never a link (T242).
 */
export function ImageThumb({ src, label, title, className, children, inBoard, compare }: {
  src: string; label: string; title: string; className?: string; children: ReactNode; inBoard?: boolean;
  compare?: [ImageCompareImage, ImageCompareImage];
}) {
  const auto = useOpensInBoard();
  const open = useSyncExternalStore(viewer.subscribe, () => viewer.shown() === src, () => false);
  useEffect(() => viewer.mount(src), [src]);
  // focus goes back to the thumbnail once the close has rendered: by then it may be the link (the rule flipped while open)
  const thumb = useRef<HTMLElement | null>(null), refocus = useRef(false);
  useEffect(() => { if (!open && refocus.current) { refocus.current = false; thumb.current?.focus({ preventScroll: true }); } }, [open]);
  const setThumb = (el: HTMLElement | null) => { thumb.current = el; };
  // the Modal opens from the first effect on, not in the mount's own commit: remounted with the dialog (a layout swap),
  // its portal would land under the dialog's (React places a portal's children before the portal that holds them), so
  // the dialog would cover it at the same z-50. One effect later it is appended after the dialog's, on top.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const sizes = useSizes(compare ? compare.map(c => c.src) : []);
  const view = views.get(src) ?? pairView(sizes[0], sizes[1]);
  const tap = () => { if (compare) views.set(src, pairView(sizes[0], sizes[1])); viewer.open(src); };
  if (!compare && asLink(inBoard ?? auto, open)) return <a ref={setThumb} href={src} target="_blank" rel="noreferrer" data-thumb title={title} className={className}>{children}</a>;
  const close = () => { refocus.current = true; viewer.close(); };
  return (
    <>
      <button ref={setThumb} type="button" data-thumb aria-haspopup="dialog" aria-label={`View ${label}`} onClick={tap}
        className={'cursor-zoom-in text-left ' + (className ?? '')}>{children}</button>
      {compare && view === 'slider'
        ? <ImageViewer open={open && mounted} onClose={closes('image', close)} compare={compare} />
        : compare
        ? <PairViewer open={open && mounted} onClose={close} pair={compare} />
        : <ImageViewer open={open && mounted} onClose={closes('image', close)} src={src} alt={label} />}
    </>
  );
}
