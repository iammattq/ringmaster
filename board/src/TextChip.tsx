// T654: a long paste kept as a file. In a box that takes images, a paste over 1,500 characters or 30 lines becomes a
// .txt attachment (api.ts pastesAsFile, uploadText) instead of text in the box; it shows as a chip the size of an
// image's thumbnail, beside the images: the text's first line (or "Pasted text"), its size, and an × while it's being
// written. The same chip shows on the sent item or message (Thumbs, an origin's pictures). Pressing it opens the text
// read-only in levain's Modal, the text kept as pasted (its line breaks and spacing). The text a page pasted is kept
// in the page, so its chip shows at once; any other is read from the board (GET /api/attachment) once per page.
import { Modal } from '@levain/ui-react';
import { FileText, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { closes } from './windows';

const frame = 'h-24 w-32 rounded-[var(--radius-md)] border border-[var(--color-border-subtle)]';
const muted = 'text-[var(--color-text-muted)]';

const texts = new Map<string, Promise<string>>();
/** Keeps a text the page already has (the paste itself) under the address its chip reads, so the chip shows at once. */
export const knowText = (src: string, text: string) => { texts.set(src, Promise.resolve(text)); };
/** The text at `src`, read once per page; a failed read is tried again at the next chip. */
function textOf(src: string): Promise<string> {
  let p = texts.get(src);
  if (!p) {
    p = fetch(src).then(r => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))));
    p.catch(() => texts.delete(src));
    texts.set(src, p);
  }
  return p;
}

/** The chip's name: the text's first line that isn't blank, cut at 80 characters; "" when it's all blank. */
export function firstLine(t: string) {
  const l = t.split('\n').map(x => x.trim()).find(Boolean) ?? '';
  return l.length > 80 ? l.slice(0, 79) + '…' : l;
}
/** The text's size as a file: "820 B", "5.1 KB", "1.0 MB". */
export function sizeOf(t: string) {
  const b = new TextEncoder().encode(t).length;
  return b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`;
}

/** A pasted text's chip in a list of thumbnails (an <li>, as Thumb is; `as="div"` in a row that isn't a list, as an
 *  origin's pictures); with `onRemove`, an × on its corner. */
export function TextChip({ src, label, onRemove, as: Tag = 'li' }: { src: string; label: string; onRemove?: () => void; as?: 'li' | 'div' }) {
  const [text, setText] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    setBroken(false);
    textOf(src).then(t => { if (live) setText(t); }, () => { if (live) setBroken(true); });
    return () => { live = false; };
  }, [src]);
  const name = (text && firstLine(text)) || 'Pasted text';
  return (
    <Tag className="relative shrink-0" data-text-chip>
      <button type="button" disabled={text === null} onClick={() => setOpen(true)} title={text === null ? undefined : `Open ${label.toLowerCase()}`}
        aria-label={`${label}: ${name}`}
        className={'flex flex-col justify-between gap-3xs overflow-hidden bg-[var(--color-surface-section)] p-2xs text-left hover:border-[var(--color-border-default)] ' + frame}>
        <span className="type-caption line-clamp-3 text-[var(--color-text-default)] [overflow-wrap:anywhere]" data-text-chip-name>
          {broken ? "Can't show it" : text === null ? 'Reading…' : name}
        </span>
        <span className={'type-caption flex items-center gap-3xs ' + muted}>
          <FileText size={12} aria-hidden className="shrink-0" />
          <span className="truncate" data-text-chip-size>{text === null ? 'Pasted text' : sizeOf(text)}</span>
        </span>
      </button>
      {onRemove && (
        <button type="button" aria-label={`Remove ${label.toLowerCase()}`} onClick={onRemove}
          className="absolute -right-2 -top-2 grid size-6 place-items-center rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-surface-elevated)] text-[var(--color-text-muted)] shadow-[var(--elevation-1)] hover:text-[var(--color-text-default)]">
          <X size={14} />
        </button>
      )}
      <Modal isOpen={open} onClose={closes('document', () => setOpen(false))} size="2xl" title={name}>
        {() => (
          <div className="space-y-2xs" data-text-reader>
            <p className={'type-caption m-0 ' + muted}>{label} · {text === null ? '' : sizeOf(text)}</p>
            <pre className="type-body-sm m-0 max-h-[65dvh] overflow-y-auto whitespace-pre-wrap font-mono [overflow-wrap:anywhere]" tabIndex={0}>{text}</pre>
          </div>
        )}
      </Modal>
    </Tag>
  );
}
