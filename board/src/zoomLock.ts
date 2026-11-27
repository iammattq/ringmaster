// T175: the Home Screen app never zooms the page. A pinch on a zoomed page with full-screen fixed layers turned the
// iPhone app white (T169); levain's ImageViewer zooms the image itself, so the page has no need to. Three layers, since
// no single one is proven on iOS 26, each only in the Home Screen app (preview.tsx's isStandalone): a Safari tab keeps
// page zoom, for accessibility.
// - the viewport meta gains maximum-scale=1, user-scalable=no;
// - the root's touch-action is pan-x pan-y (board.css, under html[data-zoom-lock]): pinch and double-tap zoom are off,
//   scrolling stays; levain's viewer sets touch-action: none on its own surface and reads every touch there;
// - WebKit's gesturestart and gesturechange are prevented (passive: false). The viewer reads pointer events, not these.

export const LOCK_VIEWPORT = 'maximum-scale=1, user-scalable=no';
const GESTURES = ['gesturestart', 'gesturechange'] as const;

/** The viewport meta's content with the lock added (once). */
export const lockedViewport = (content: string) =>
  /maximum-scale|user-scalable/.test(content) ? content : `${content}, ${LOCK_VIEWPORT}`;

type Doc = Pick<Document, 'querySelector' | 'addEventListener' | 'removeEventListener'> & { documentElement: Pick<HTMLElement, 'setAttribute' | 'removeAttribute'> };

/** Locks page zoom when `standalone`; nothing otherwise. Returns what undoes it. */
export function lockZoom(doc: Doc, standalone: boolean): () => void {
  if (!standalone) return () => {};
  const meta = doc.querySelector('meta[name="viewport"]');
  const was = meta?.getAttribute('content') ?? null;
  if (meta && was !== null) meta.setAttribute('content', lockedViewport(was));
  doc.documentElement.setAttribute('data-zoom-lock', '');
  const stop = (e: Event) => e.preventDefault();
  for (const g of GESTURES) doc.addEventListener(g, stop, { passive: false });
  return () => {
    if (meta && was !== null) meta.setAttribute('content', was);
    doc.documentElement.removeAttribute('data-zoom-lock');
    for (const g of GESTURES) doc.removeEventListener(g, stop);
  };
}
