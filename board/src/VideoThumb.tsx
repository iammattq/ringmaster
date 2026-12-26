// T229: a to-do's screen recording in its dialog, as a thumbnail beside its images: the clip's first frame (a muted
// video that loads only its metadata and first frame) with a play mark and its length. A tap plays it as an image opens:
// on a desktop browser a link to the clip in a new tab, where the browser plays it; in the Home Screen app and at phone
// widths (ImageViewer's rule) a viewer over the dialog, levain's Modal on its solid scrim, the clip playing with its
// controls, closing back to the dialog. No editing or trimming.
// - A clip this browser can't decode (an iPhone's HEVC .mov in a desktop Chromium without HEVC: D-T229hevc, no
//   converter) shows a plain frame with the play mark and "Plays on the phone"; the tap still opens it. canPlayType
//   can't tell (Chromium says "" for video/quicktime yet plays an H.264 .mov), so only the video's own error decides.
import { Button, Modal } from '@levain/ui-react';
import { Play, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useOpensInBoard } from './ImageViewer';
import { closes } from './windows';

/** A clip's length as the phone's Photos says it: "0:07", "1:02". */
export function clipLength(s: number) {
  if (!Number.isFinite(s) || s <= 0) return '';
  const t = Math.max(1, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

const frame = 'h-24 w-32 rounded-[var(--radius-md)] border border-[var(--color-border-subtle)]';
const chip = 'rounded-full bg-black/65 text-white';

/** The thumbnail's face: the first frame (or the can't-play frame), the play mark, the length. */
function Face({ src, label, onLength, broken, onBroken, length }: {
  src: string; label: string; length: string; broken: boolean; onLength: (s: number) => void; onBroken: () => void
}) {
  // #t: Safari on the iPhone draws no frame for a video that hasn't played unless asked for a time
  const at = src.includes('#') ? src : src + '#t=0.001';
  return (
    <span className={'relative block overflow-hidden bg-[var(--color-surface-section)] ' + frame} data-video-thumb={broken ? 'cant-play' : 'frame'}>
      {broken
        ? <span className="type-caption absolute inset-x-0 bottom-2xs text-center text-[var(--color-text-muted)]">Plays on the phone</span>
        : <video src={at} muted playsInline preload="metadata" aria-hidden="true" tabIndex={-1} className="pointer-events-none size-full object-cover object-top"
            onLoadedMetadata={e => onLength(e.currentTarget.duration)} onError={onBroken} />}
      <span className={'absolute left-1/2 top-1/2 grid size-8 -translate-x-1/2 -translate-y-1/2 place-items-center ' + chip + (broken ? ' -mt-2' : '')}>
        <Play size={16} fill="currentColor" aria-hidden="true" className="translate-x-px" />
      </span>
      {/* white set inline: type-caption brings its own (muted) colour */}
      {length && !broken && <span className={'type-caption absolute bottom-3xs right-3xs px-2xs tabular-nums ' + chip} style={{ color: '#fff' }} data-video-length>{length}</span>}
      <span className="sr-only">{label}{length ? `, ${length}` : ''}</span>
    </span>
  );
}

/** The viewer over the dialog: the clip playing with its controls on levain's solid scrim, levain's ✕ to close. */
function VideoViewer({ open, onClose, src, label }: { open: boolean; onClose: () => void; src: string; label: string }) {
  return (
    <Modal isOpen={open} onClose={closes('clip', onClose)} scrim="solid" bare label={label}>
      {close => (
        <div data-video-viewer="" onClick={e => { if (e.target === e.currentTarget) close(); }}
          className="absolute inset-0 grid place-items-center"
          style={{ padding: 'calc(max(var(--safe-top), 1rem) + 3rem) max(var(--safe-right), 1rem) max(var(--safe-bottom), 1rem) max(var(--safe-left), 1rem)' }}>
          <video src={src} controls autoPlay playsInline aria-label={label}
            className="block max-h-full max-w-full rounded-[var(--radius-md)]" />
          <Button variant="secondary" size="icon" aria-label="Close" onClick={close}
            className="fixed right-[max(var(--safe-right),var(--spacing-xs))] top-[max(var(--safe-top),var(--spacing-xs))] z-10 size-11 rounded-full">
            <X className="h-5 w-5" aria-hidden="true" />
          </Button>
        </div>
      )}
    </Modal>
  );
}

/** A recording's thumbnail: a link to the clip on a desktop, the viewer over the dialog in the app and on a phone.
 *  `inBoard` overrides the rule (tests, captures). */
export function VideoThumb({ src, label, className, inBoard }: { src: string; label: string; className?: string; inBoard?: boolean }) {
  const auto = useOpensInBoard();
  const [open, setOpen] = useState(false);
  const [length, setLength] = useState('');
  const [broken, setBroken] = useState(false);
  const thumb = useRef<HTMLElement | null>(null), refocus = useRef(false);
  useEffect(() => { if (!open && refocus.current) { refocus.current = false; thumb.current?.focus({ preventScroll: true }); } }, [open]);
  useEffect(() => { setBroken(false); setLength(''); }, [src]);
  const face = <Face src={src} label={label} length={length} broken={broken} onLength={s => setLength(clipLength(s))} onBroken={() => setBroken(true)} />;
  const play = src.replace(/#recording$/, '');
  if (!(inBoard ?? auto) && !open) {
    return <a ref={el => { thumb.current = el; }} href={play} target="_blank" rel="noreferrer" data-thumb title={`Play ${label.toLowerCase()} in a new tab`} className={className}>{face}</a>;
  }
  return (
    <>
      <button ref={el => { thumb.current = el; }} type="button" data-thumb aria-haspopup="dialog" aria-label={`Play ${label}`} onClick={() => setOpen(true)}
        className={'cursor-pointer text-left ' + (className ?? '')}>{face}</button>
      <VideoViewer open={open} onClose={() => { refocus.current = true; setOpen(false); }} src={play} label={label} />
    </>
  );
}
