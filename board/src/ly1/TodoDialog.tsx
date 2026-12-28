// A to-do's dialog (T23, T29; D257, D270): the "+" on To do grows into it to add one, and a to-do's card grows into it
// to edit one. A large text area for the idea, and its images: pasted (Ctrl+V / Cmd+V anywhere while the dialog is
// open) or picked with Add image (the photo library on the phone, a file picker on desktop), shown as thumbnails with
// an ×, each opening in a new tab. Up to 4, 5 MB each, PNG, JPEG, WebP or SVG (T200: shown only through <img>, never
// inline, so its script never runs); the server keeps them (POST /api/upload) and checks again. T229: an idea's dialog
// takes screen recordings too (Add image or video; MP4, MOV or WebM, 30 MB), within the same 4, shown as a thumbnail of
// the first frame with a play mark and its length (VideoThumb); a question's takes images only. Its images part
// (ImageField) is every answer's in Your work too (T382, T396), and takes a drop of files as well as a paste (T396). The actions are the caller's (Add), or an idea's own (IdeaActions: Queue, Assess, Start, Drop).
import { Button, TextArea, Tooltip } from '@levain/ui-react';
import { ImagePlus, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { attachmentSrc, IMAGE, isRecording, isText, pastesAsFile, RECORDING, upload, uploadText } from '../api';
import { ImageThumb } from '../ImageViewer';
import { knowText, TextChip } from '../TextChip';
import { VideoThumb } from '../VideoThumb';

/** A to-do's most characters (core/board/actions.mjs MAX.todo): the field says so before the server refuses. */
export const TODO_MAX = 2000;
const fmt = (n: number) => n.toLocaleString('en-CA');
export const fits = (text: string) => text.trim().length <= TODO_MAX;
type Written = { text: string; images?: string[] };
export const sameNote = (was: Written, now: Written) => now.text.trim() === was.text && (now.images ?? []).join('\n') === (was.images ?? []).join('\n');
/** Whether a note's dialog can close with nothing lost (T1052): it is as it was, or closing it saves it. */
export const closesWhole = (was: Written, now: Written, { gone, busy }: { gone: boolean; busy: boolean }) =>
  !busy && (sameNote(was, now) || (!gone && !!now.text.trim() && fits(now.text)));
/** The cap's line: the error past it, a quiet count near it, nothing otherwise. A question's cap is the same 2,000
 *  (core/board/questions.mjs MAX_QUESTION). */
export const capError = (text: string, noun: Noun) => { const n = text.trim().length; return n > TODO_MAX ? `This ${noun === 'idea' ? 'feature' : noun} is ${fmt(n)} characters; the most is ${fmt(TODO_MAX)}.` : ''; };
export const capCount = (text: string) => { const n = text.trim().length; return n > TODO_MAX * 0.9 && n <= TODO_MAX ? `${fmt(n)} / ${fmt(TODO_MAX)}` : ''; };
const muted = 'text-[var(--color-text-muted)]';
const frame = 'h-24 w-32 rounded-[var(--radius-md)] border border-[var(--color-border-subtle)]';

/** What the fields hold: an idea (Add idea, an idea's dialog), a task (Add task, T251) or a question (Ask a question, T80). */
export type Noun = 'idea' | 'task' | 'question' | 'brainstorm';
const FIELD: Record<Noun, { label: string; placeholder: string; rows: number; holds: string }> = {
  idea: { label: 'Feature', placeholder: "What's the feature? Paste a screenshot to attach it.", rows: 8, holds: 'A feature' },
  task: { label: 'Task', placeholder: "What's the task? Paste a screenshot to attach it.", rows: 8, holds: 'A task' },
  question: { label: 'Question', placeholder: 'Ask about the work. Paste a screenshot to attach it.', rows: 5, holds: 'A question' },
  brainstorm: { label: 'Brainstorm', placeholder: 'What do you want to think through? Paste a screenshot to attach it.', rows: 5, holds: 'A brainstorm' },
};

/**
 * An idea's actions: Queue, Assess (T99: a feasibility read asked of the PM, in levain's info tone; off while the idea's
 * assessment waits on its answer), Start, Drop. `ok` is false while the text is past its cap or an image is uploading.
 */
export function IdeaActions({ ok, assessing, queue, assess, start, drop }: {
  ok: boolean; assessing: boolean; queue: () => void; assess: () => void; start: () => void; drop: () => void
}) {
  return (
    <div className="flex flex-wrap gap-3xs" data-dialog-actions>
      <Button size="sm" variant="primary" disabled={!ok} onClick={queue}>Queue</Button>
      <Button size="sm" variant="outline" className="assess-button" disabled={!ok || assessing} data-assess-button
        title={assessing ? 'Being assessed: the answer shows on the card' : 'Ask the PM for a first read on feasibility'} onClick={assess}>Assess</Button>
      <Button size="sm" variant="outline" disabled={!ok} onClick={start}>Start</Button>
      <Button size="sm" variant="ghost" onClick={drop}>Drop</Button>
    </div>
  );
}

/**
 * The fields: the idea's (or question's, `noun`) text area and the images (ImageField). `onSubmit` is Ctrl+Enter /
 * Cmd+Enter (Add, in the Add dialog); `onBusy` says while an image is on its way (Add waits for it).
 */
export function TodoFields({ id, text, onText, onBlur, onSubmit, autoFocus, images, onImages, onBusy, noun = 'idea' }: {
  id: string; text: string; onText: (t: string) => void; onBlur?: () => void; onSubmit?: () => void; autoFocus?: boolean
  images: string[]; onImages: (images: string[]) => void; onBusy?: (busy: boolean) => void; noun?: Noun
}) {
  const field = FIELD[noun];
  const error = capError(text, noun);
  const box = useRef<HTMLTextAreaElement>(null);
  // the dialog focuses its panel as it opens (after this mounts): the text area takes it back a frame later
  useEffect(() => { if (!autoFocus) return; const f = requestAnimationFrame(() => box.current?.focus()); return () => cancelAnimationFrame(f); }, [autoFocus]);

  return (
    <div className="flex flex-col gap-sm">
      <TextArea ref={box} id={id} label={field.label} rows={field.rows} value={text} placeholder={field.placeholder}
        onChange={e => onText(e.target.value)} onBlur={onBlur}
        onKeyDown={e => { if (onSubmit && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSubmit(); } }}
        error={error || undefined} helperText={capCount(text) || undefined} textareaClassName="type-body-sm" />
      {/* an idea (and a task, T251) takes recordings too (T229); a question, images only */}
      <ImageField images={images} onImages={onImages} onBusy={onBusy} holds={field.holds} recordings={noun !== 'question' && noun !== 'brainstorm'} />
    </div>
  );
}

/**
 * The images part (TodoFields', and a look's Needs work's, T382): thumbnails with an ×, Add image (the photo library on
 * the phone, a file picker on desktop) and a paste. `onBusy` says while an image is on its way (its caller's Send waits
 * for it). A paste anywhere on the page is the field's while it's live: mounted in an open dialog, and not inert (T259:
 * the add menu keeps all three forms mounted, the ones not on screen, and all of them when it's closed, inert, so a paste
 * goes to the form in view only). Files dropped on it attach too (T396), the field outlined while they're over it.
 * `holds`: what the cap's line names ("A question holds 4 images at most").
 * With `box`, a message box's field and controls, it's that box (T1095, chat.css .chat-box): the images over the words, Add
 * image a + in the row under them, a drop taken anywhere on it. `off`: it takes no images just now.
 */
export function ImageField({ images, onImages, onBusy, holds, recordings = false, box, off = false }: {
  images: string[]; onImages: (images: string[]) => void; onBusy?: (busy: boolean) => void; holds: string; recordings?: boolean; box?: ReactNode; off?: boolean
}) {
  const root = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(0);
  const [over, setOver] = useState(false);
  // the latest images and count in flight, for uploads that land one after another
  const current = useRef(images), inFlight = useRef(0);
  current.current = images;
  useEffect(() => { onBusy?.(sending > 0); }, [sending]); // eslint-disable-line react-hooks/exhaustive-deps
  const isOff = useRef(off);
  isOff.current = off;
  useEffect(() => { if (off) setNote(''); }, [off]);

  /** Attaches files in order while there's room; the first one refused says why. */
  const attach = async (files: File[]) => {
    if (!files.length) return;
    setNote('');
    const room = IMAGE.most - current.current.length - inFlight.current;
    if (room <= 0) { setNote(`${holds} holds ${IMAGE.most} images at most`); return; }
    const take = files.slice(0, room);
    let why = files.length > room ? `${holds} holds ${IMAGE.most} images at most` : '';
    inFlight.current += take.length; setSending(inFlight.current);
    for (const f of take) {
      const r = await upload(f, recordings);
      inFlight.current--; setSending(inFlight.current);
      if (r.ok) { current.current = [...current.current, r.image]; onImages(current.current); }
      else why ||= r.error;
    }
    setNote(why);
  };
  /** A long paste kept as a file (T654), in the same 4. */
  const attachText = async (text: string) => {
    setNote('');
    if (IMAGE.most - current.current.length - inFlight.current <= 0) { setNote(`${holds} holds ${IMAGE.most} attachments at most`); return; }
    inFlight.current++; setSending(inFlight.current);
    const r = await uploadText(text);
    inFlight.current--; setSending(inFlight.current);
    if (!r.ok) { setNote(r.error); return; }
    knowText(attachmentSrc(r.image), text);
    current.current = [...current.current, r.image]; onImages(current.current);
  };
  const attachRef = useRef(attach), attachTextRef = useRef(attachText);
  attachRef.current = attach; attachTextRef.current = attachText;
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      if (isOff.current) return;
      const files = [...(e.clipboardData?.items ?? [])].filter(i => i.kind === 'file').map(i => i.getAsFile()).filter((f): f is File => !!f);
      if (!files.length) {
        // a long paste into this field's own box becomes a file (T654); any other text pastes as text
        const text = e.clipboardData?.getData('text/plain') ?? '';
        if (!pastesAsFile(text) || !inOwnBox(root.current, e.target) || root.current?.closest('[inert]')) return;
        e.preventDefault();
        void attachTextRef.current(text);
        return;
      }
      if (root.current?.closest('[inert]')) return; // a form out of view (T259)
      // a box always on the page (T406 step 3: Ask's, in the column) takes a paste only while focus is in it
      const scope = root.current?.closest('[data-paste-focused]');
      if (scope && !scope.contains(document.activeElement)) return;
      e.preventDefault();
      void attachRef.current(files);
    };
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, []);
  const remove = (image: string) => { setNote(''); current.current = current.current.filter(i => i !== image); onImages(current.current); };
  const full = images.length + sending >= IMAGE.most;
  const carriesFiles = (e: DragEvent) => [...e.dataTransfer.types].includes('Files');

  const drops = {
    onDragOver: (e: DragEvent) => { if (off || !carriesFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setOver(true); },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); },
    onDrop: (e: DragEvent) => { if (off || !carriesFiles(e)) return; e.preventDefault(); setOver(false); void attach([...e.dataTransfer.files]); },
  };
  const list = (images.length > 0 || sending > 0) && (
    <ul aria-label="Images" className="flex flex-wrap gap-xs">
      {images.map((im, i) => <Thumb key={im} src={attachmentSrc(im)} label={labelOf(images, i)} onRemove={() => remove(im)} />)}
      {Array.from({ length: sending }, (_, i) => (
        <li key={'sending-' + i} className={'grid place-items-center border-dashed type-caption ' + frame + ' ' + muted}>Adding…</li>
      ))}
    </ul>
  );
  const most = `${IMAGE.most} ${recordings ? 'attachments' : 'images'}, the most`;
  // .mov and .mp4 by name too: a desktop browser may give a .mov no type, and the picker then greys it out
  const files = <input ref={picker} type="file" accept={[...IMAGE.types, ...(recordings ? [...RECORDING.types, '.mov', '.mp4', '.webm'] : [])].join(',')} multiple hidden
    aria-label={recordings ? 'Choose images or videos' : 'Choose images'}
    onChange={e => { const chosen = [...(e.target.files ?? [])]; e.target.value = ''; void attach(chosen); }} />;
  const said = note && <p role="alert" className="type-caption text-[var(--color-error-fg)]">{note}</p>;

  if (box) return (
    <div ref={root} data-image-field data-chat-box data-off={off || undefined} data-drop-over={over || undefined} className="chat-box" {...drops}>
      {list}
      {box}
      {!off && <>
        <Tooltip content="Add image, or paste one" placement="top">
          <Button size="sm" variant="ghost" iconOnly Icon={Plus} aria-label="Add image" className="chat-box-add" disabled={full} onClick={() => picker.current?.click()} />
        </Tooltip>
        {full && <span className={'chat-box-full type-caption ' + muted}>{most}</span>}
        {files}
      </>}
      {said}
    </div>
  );
  return (
    <div ref={root} data-image-field data-drop-over={over || undefined}
      className={'flex flex-col gap-sm rounded-[var(--radius-md)]' + (over ? ' outline-dashed outline-2 outline-offset-4 outline-[var(--color-text-muted)]' : '')} {...drops}>
      {list}
      <div className="flex flex-wrap items-center gap-xs">
        <Button size="sm" variant="outline" Icon={ImagePlus} disabled={full} onClick={() => picker.current?.click()}>{recordings ? 'Add image or video' : 'Add image'}</Button>
        <span className={'type-caption ' + muted}>{full ? most : 'or paste one'}</span>
        {files}
      </div>
      {said}
    </div>
  );
}

/** Whether a paste's target is the box this field's images go with (T654): a text box inside the field's nearest
 *  ancestor that holds one (the dialog's fields, the chat's composer, an answer's notes). */
export function inOwnBox(field: Element | null, target: EventTarget | null) {
  if (!field || !(target instanceof HTMLTextAreaElement)) return false;
  for (let a = field.parentElement; a; a = a.parentElement) if (a.querySelector('textarea')) return a.contains(target);
  return false;
}

/** A to-do's image in its dialog, as a decision's (items.tsx, Picture): a fixed-size thumbnail that opens in a new tab,
 *  or in the board's viewer in the Home Screen app and at phone widths (T111); with `onRemove`, an × on its corner. */
export function Thumb({ src, label, onRemove }: { src: string; label: string; onRemove?: () => void }) {
  const [broken, setBroken] = useState(false);
  // a long paste kept as a file (T654): its chip, which opens the text
  if (isText(src)) return <TextChip src={src} label={label} onRemove={onRemove} />;
  return (
    <li className="relative">
      {isRecording(src) ? <VideoThumb src={src} label={label} className="block" /> : <ImageThumb src={src} label={label} title={`Open ${label.toLowerCase()} in a new tab`} className="block">
        {broken
          ? <span className={'grid place-items-center type-caption ' + frame + ' ' + muted}>Can't show it</span>
          : <img src={src} alt={label} onError={() => setBroken(true)} className={'bg-[var(--color-surface-section)] object-cover object-top ' + frame} />}
      </ImageThumb>}
      {onRemove && (
        <button type="button" aria-label={`Remove ${label.toLowerCase()}`} onClick={onRemove}
          className="absolute -right-2 -top-2 grid size-6 place-items-center rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-surface-elevated)] text-[var(--color-text-muted)] shadow-[var(--elevation-1)] hover:text-[var(--color-text-default)]">
          <X size={14} />
        </button>
      )}
    </li>
  );
}

/** A to-do's images, read-only (a Queued line's dialog). */
export function Thumbs({ images }: { images?: string[] }) {
  if (!images?.length) return null;
  return <ul aria-label="Images" className="flex flex-wrap gap-xs">{images.map((im, i) => <Thumb key={im} src={attachmentSrc(im)} label={labelOf(images, i)} />)}</ul>;
}

/** "Image 2", "Recording 1" (T229) or "Pasted text 1" (T654): each counted among its own kind. */
export function labelOf(list: string[], i: number) {
  const kind = (x: string) => (isText(x) ? 'Pasted text' : isRecording(x) ? 'Recording' : 'Image');
  return `${kind(list[i])} ${list.slice(0, i + 1).filter(x => kind(x) === kind(list[i])).length}`;
}
