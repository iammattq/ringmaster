// The designer's items (decide, look, run): what each says, how it is answered, and its markers on a card.
import { Button, StatusCardDialogStack, TextArea, type ImageCompareImage, type StatusMarker } from '@levain/ui-react';
import { motion as motionFor } from '@levain/tokens';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Check, Copy, ExternalLink, Image as ImageIcon, Link2, Pause, Play } from 'lucide-react';
import { Fragment, useRef, useState, type ReactNode, type Ref } from 'react';
import type { Decision, Link, Look, Origin, Run } from '../../core/types';
import { attachmentSrc, imageSrc, isImage, isRecording } from './api';
import { DialogBody } from './dialog';
import { ImageThumb } from './ImageViewer';
import { VideoThumb } from './VideoThumb';
import { originHead } from './origins';
import { day } from './time';
import { StatusLabel } from './ly1/status';
import { NEEDS_WORDS, PAIR_STEPS, needsWords, pairAnswers, pairCanSend, pairIds, pairStack, pairStart, withNotes } from './pairs';
import { useDraft } from './update';
import { LetterButtons, OptionList, recOf } from './options';

/** `origins`: the designer's cards a decide or look answers (T73, core/board/origins.mjs), from the state. */
export type Item = (
  | { kind: 'decide'; id: string; title: string; d: Decision }
  | { kind: 'look'; id: string; title: string; l: Look }
  | { kind: 'run'; id: string; title: string; r: Run }
) & { origins?: Origin[] };
export type LookItem = Extract<Item, { kind: 'look' }>;
export type DecideItem = Extract<Item, { kind: 'decide' }>;
/** A slot in Your work: one item, or a look pinned over the decide it's `for` (T36, pairs.ts), answered together. */
export type Slot = Item | { kind: 'pair'; id: string; look: LookItem; decide: DecideItem };
// the kinds' labels in the theme's accent (TH1; in Cobalt Mono and Cobalt Warm, the text colour)
export const KIND = { decide: { label: 'Decide', tone: 'accent' }, look: { label: 'Look', tone: 'accent' }, run: { label: 'Run', tone: 'accent' } } as const;

export const muted = 'text-[var(--color-text-muted)]';
export const faint = 'text-[var(--color-text-faint,var(--color-text-muted))]';

/** Every link an item carries: `link` as one unnamed link, then the named `links`. */
export function linksOf(it: Item): Link[] {
  const one = it.kind === 'decide' ? it.d.link : it.kind === 'look' ? it.l.link : undefined;
  const many = (it.kind === 'decide' ? it.d.links : it.kind === 'look' ? it.l.links : it.r.links) ?? [];
  // a look's target that isn't an image (a brief, a URL) is a link (T242), named as its target
  const target = it.kind === 'look' && it.l.target && !isImage(it.l.target) ? [{ name: targetLabel(it.l), url: it.l.target }] : [];
  return [...(one ? [{ name: '', url: one }] : []), ...many, ...target];
}
/** T242: what a look's target is called. A before image of the same frame is "Before", a design the work copies
 *  (`reference: true`) "Reference"; anything else (a noBefore look's, a brief, a URL) is its "Target". */
export const targetLabel = (l: Look) => (l.reference ? 'Reference' : l.noBefore === undefined && isImage(l.target) ? 'Before' : 'Target');
export function imagesOf(it: Item): { label: string; src: string }[] {
  const out: { label: string; src: string }[] = [];
  // T242: a look's screenshot is its one After thumbnail; a paired target opens from it (lookPair), so it isn't drawn
  // again. An image target with no pair (a noBefore look) is a thumbnail of its own; any other target is a link.
  const paired = lookPair(it, s => s);
  if (it.kind === 'look') {
    if (it.l.screenshot) out.push({ label: 'After', src: it.l.screenshot });
    if (it.l.target && isImage(it.l.target) && !paired) out.push({ label: targetLabel(it.l), src: it.l.target });
  }
  const rec = recordingOf(it);
  for (const l of linksOf(it)) if (isImage(l.url) && !sameFile(l.url, rec) && !paired?.srcs.some(p => sameFile(p, l.url)) && !out.some(o => o.src.replace(/^file:\/\//, '') === l.url.replace(/^file:\/\//, ''))) out.push({ label: l.name || 'Image', src: l.url });
  return out;
}

const sameFile = (a?: string, b?: string) => !!a && !!b && a.replace(/^file:\/\//, '') === b.replace(/^file:\/\//, '');
/** A motion look's recording (T221): its `recording` (looks add sets it, from the field or a .webm/.mp4/.gif its what
 *  or links name), else a link to one. Other items have none. */
export function recordingOf(it: Item): string | undefined {
  if (it.kind !== 'look') return undefined;
  return it.l.recording ?? linksOf(it).find(l => !/^https?:/.test(l.url) && /\.(webm|mp4|gif)$/i.test(l.url))?.url;
}

/**
 * D-T175compare: a look with both a screenshot and a target image opens the two as a pair in the viewer's slider,
 * Before (or Reference: a look that copies a design, T242) on the left, After on the right, from its one After
 * thumbnail (T242). A target that isn't an image (a brief, a URL), or a look with no before (noBefore), has no pair;
 * nor does any other item. `srcs`: the two as the look names them.
 */
export function lookPair(it: Item, from: (src: string) => string = imageSrc): { compare: [ImageCompareImage, ImageCompareImage]; srcs: string[] } | null {
  if (it.kind !== 'look' || it.l.noBefore !== undefined || !isImage(it.l.screenshot) || !isImage(it.l.target)) return null;
  const { screenshot, target } = it.l as Required<Pick<Look, 'screenshot' | 'target'>>;
  return { compare: [{ label: targetLabel(it.l), src: from(target) }, { label: 'After', src: from(screenshot) }], srcs: [target, screenshot] };
}

/** A preview's sample items carry `sample: true` (demo/snapshot.mjs --samples), so they can't pass for real ones. */
export const isSample = (x: object) => (x as { sample?: boolean }).sample === true;
export const SAMPLE: StatusMarker = { label: 'sample', tone: 'muted', title: 'A sample item, not part of this project' };

export function itemMarkers(it: Item): StatusMarker[] {
  const m: StatusMarker[] = [];
  if (isSample(it.kind === 'decide' ? it.d : it.kind === 'look' ? it.l : it.r)) m.push(SAMPLE);
  if (it.kind === 'decide' && it.d.blocks) m.push({ label: 'blocks ' + it.d.blocks, tone: 'accent', title: 'Blocks ' + it.d.blocks });
  if (it.kind === 'decide' && it.d.options?.length) m.push({ label: it.d.options.length + ' options' });
  if (it.kind === 'look' && it.l.options?.length) m.push({ label: it.l.options.length + ' options' });
  if (it.kind === 'run') m.push({ label: it.r.commands.length + (it.r.commands.length === 1 ? ' command' : ' commands') });
  const imgs = imagesOf(it).length, links = linksOf(it).filter(l => !isImage(l.url)).length;
  if (imgs) m.push({ icon: ImageIcon, label: String(imgs), title: imgs + (imgs === 1 ? ' image' : ' images') });
  if (links) m.push({ icon: Link2, label: String(links), title: links + (links === 1 ? ' link' : ' links') });
  return m;
}

/**
 * An image in a dialog (BOARD.md, "Opening"): a small thumbnail of one fixed size with its label; a tap opens the
 * full image in a new tab, or in the Home Screen app and at phone widths in the board's viewer (T111, ImageViewer).
 * If the server can't give it, its path as text. `compare`: the viewer opens this pair instead (lookPair).
 */
function Picture({ label, src, from = imageSrc, compare, caption = true }: { label: string; src: string; from?: (src: string) => string; compare?: [ImageCompareImage, ImageCompareImage]; caption?: boolean }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <p className={'type-caption break-all ' + muted}>{label}: {src}</p>;
  // a to-do's screen recording (T229): its first frame with a play mark and length
  if (isRecording(src)) return (
    <span className="block w-32 shrink-0 space-y-3xs">
      <VideoThumb src={from(src)} label={label} className="block" />
      <span className={'type-caption block truncate ' + muted}>{label}</span>
    </span>
  );
  return (
    <ImageThumb src={from(src)} label={label} title={`Open "${label}" in a new tab`} compare={compare} className="block w-32 shrink-0 space-y-3xs">
      <img src={from(src)} alt={label} onError={() => setBroken(true)}
        className="h-24 w-32 rounded-[var(--radius-md)] border border-[var(--color-border-subtle)] bg-[var(--color-surface-section)] object-cover object-top" />
      {caption && <span className={'type-caption block truncate ' + muted}>{label}</span>}
    </ImageThumb>
  );
}

function Links({ links }: { links: Link[] }) {
  if (!links.length) return null;
  return (
    <ul className="flex flex-wrap gap-2xs">
      {links.map(l => (
        <li key={l.url}>
          <a href={l.url} target="_blank" rel="noreferrer" className={'type-caption inline-flex items-center gap-3xs rounded-full bg-[var(--color-surface-section)] px-2xs py-3xs ' + muted}>
            <ExternalLink size={12} aria-hidden /> {l.name || l.url.replace(/^file:\/\//, '').split('/').pop()}
          </a>
        </li>
      ))}
    </ul>
  );
}

type Draft = [string, (v: string) => void, () => void];

/** The comment box and Send, which becomes "Sent" in place. With no `onSend`, the box alone: its caller's Send sends it
 *  (the paired decide step, T78). `hint`: a line under the box (T113's "Say what needs work"); `box`: the box itself,
 *  for its caller to focus. */
function Comment({ label, onSend, draft: [text, setText, clear], hint, box }: { label: string; onSend?: (text: string) => Promise<boolean>; draft: Draft; hint?: string; box?: Ref<HTMLTextAreaElement> }) {
  const reduce = useReducedMotion();
  const [sent, setSent] = useState(false);
  return (
    <div className="space-y-2xs">
      <TextArea ref={box} id="comment" label={label} rows={2} value={text} onChange={e => setText(e.target.value)} helperText={hint} />
      {onSend && <motion.div layout transition={motionFor('shift', reduce)} className="inline-flex">
        <AnimatePresence mode="popLayout" initial={false}>
          {sent ? (
            <motion.span key="sent" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: motionFor('contentIn', reduce) }} className={'type-label inline-flex items-center gap-3xs ' + muted}><Check size={14} /> Sent</motion.span>
          ) : (
            <motion.span key="send" exit={{ opacity: 0, transition: motionFor('contentOut', reduce) }}>
              <Button size="sm" variant="outline" disabled={!text.trim()} onClick={async () => { if (await onSend(text.trim())) { clear(); setSent(true); } }}>Send</Button>
            </motion.span>
          )}
        </AnimatePresence>
      </motion.div>}
    </div>
  );
}

/**
 * A motion look's recording, played in place (T221): muted and looping, from the start unless the designer's system
 * asks for reduced motion; the screenshot is its poster, and Pause/Play below it. A GIF can't pause, so paused it
 * shows the poster; with no poster it just plays. If the server can't give it, its path as text.
 */
export function Recording({ src, poster, from = imageSrc }: { src: string; poster?: string; from?: (src: string) => string }) {
  const reduce = useReducedMotion();
  const [playing, setPlaying] = useState(!reduce);
  const [broken, setBroken] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  if (broken) return <p className={'type-caption break-all ' + muted}>Recording: {src}</p>;
  const gif = /\.gif$/i.test(src);
  const toggle = () => {
    const v = video.current;
    if (v) { if (v.paused) void v.play().catch(() => {}); else v.pause(); }
    else setPlaying(p => !p);
  };
  const frame = 'block aspect-video w-full rounded-[var(--radius-md)] border border-[var(--color-border-subtle)] bg-[var(--color-surface-section)] object-contain';
  return (
    <figure className="max-w-xl space-y-3xs" data-recording>
      {gif
        ? <img src={from(playing || !poster ? src : poster)} alt={playing || !poster ? 'Recording' : 'Recording, paused'} onError={() => setBroken(true)} className={frame} />
        : <video ref={video} src={from(src)} poster={poster ? from(poster) : undefined} muted loop playsInline autoPlay={!reduce} preload="metadata"
            aria-label="Recording" onError={() => setBroken(true)} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} className={frame} />}
      <figcaption className="flex items-center gap-2xs">
        {(!gif || poster) && <Button size="sm" variant="ghost" Icon={playing ? Pause : Play} onClick={toggle}>{playing ? 'Pause' : 'Play'}</Button>}
        <span className={'type-caption ' + muted}>Recording, muted</span>
      </figcaption>
    </figure>
  );
}

/** An origin's picture's label: "T5 screenshot 2", "T5 recording"; each numbered among its own kind when there are two
 *  or more of that kind (T229: a recording beside the screenshots). */
export function pictureLabel(code: string, images: string[], i: number) {
  const rec = isRecording(images[i]), mine = images.filter(x => isRecording(x) === rec);
  return `${code} ${rec ? 'recording' : 'screenshot'}${mine.length > 1 ? ' ' + (mine.indexOf(images[i]) + 1) : ''}`;
}

/** An item's recording (a motion look's, T221), its pictures, then `children`, then its links. */
function Media({ item, children }: { item: Item; children?: ReactNode }) {
  const rec = recordingOf(item);
  const imgs = imagesOf(item), links = linksOf(item).filter(l => !isImage(l.url) && !sameFile(l.url, rec)), pair = lookPair(item);
  return (
    <>
      {rec && <Recording src={rec} poster={item.kind === 'look' && isImage(item.l.screenshot) ? item.l.screenshot : undefined} />}
      {imgs.length > 0 && (
        <div className="flex flex-wrap items-start gap-sm">
          {/* D-T242label: a look's screenshot (its After) has no word under it; its alt and the slider still name it */}
          {imgs.map(i => <Picture key={i.src} {...i} compare={pair?.srcs.includes(i.src) ? pair.compare : undefined}
            caption={!(item.kind === 'look' && i.src === item.l.screenshot)} />)}
        </div>
      )}
      {children}
      <Links links={links} />
    </>
  );
}
/**
 * Where the item came from (T73): each card of the designer's it answers, "From your card T57 · 23 Nov", then their words
 * as they wrote them and their screenshots as thumbnails that open full size. An archived card (no longer taken) shows
 * the done or ledger line that names it, said as such. Nothing for an item without one.
 */
export function Origins({ origins }: { origins?: Origin[] }) {
  if (!origins?.length) return null;
  return (
    <div data-origins className="space-y-sm border-t border-[var(--color-border-subtle)] pt-sm">
      {origins.map(o => (
        <section key={o.code} aria-label={originHead(o)} className="space-y-2xs">
          <p className={'type-caption ' + faint}>
            {originHead(o)}{o.at ? ' · ' + day(o.at) : ''}
          </p>
          <p className={'type-body-sm whitespace-pre-line ' + muted}>{o.text}</p>
          {o.images?.length ? (
            <div className="flex flex-wrap items-start gap-sm">
              {o.images.map((src, i) => <Picture key={src} label={pictureLabel(o.code, o.images!, i)} src={src} from={attachmentSrc} />)}
            </div>
          ) : null}
        </section>
      ))}
    </div>
  );
}

/** The PM's rec in words, when it says more than the option it names (its reason; T238): the option's own row is
 *  marked Recommended, so a rec that is only the option isn't said twice. */
const recLine = (rec: string | undefined, options: string[] | undefined) =>
  rec && !(options?.length && recOf(rec, options)?.trim() === rec.trim()) ? rec : null;

/** A decide's question, its options as a lettered list (T238; a tap on a row is `onPick`), the PM's recommendation, its
 *  pictures and links, its origins (its answers are the caller's). */
function DecideContent({ item, picked, onPick }: { item: DecideItem; picked?: string | null; onPick?: (o: string) => void }) {
  const rec = recLine(item.d.rec, item.d.options);
  return (
    <>
      <p className="type-body">{item.d.q}</p>
      {item.d.options?.length ? <OptionList options={item.d.options} rec={item.d.rec} picked={picked} onPick={onPick} label="The options" /> : null}
      {rec && <p className={'type-body-sm ' + muted}>PM recommends: {rec}</p>}
      <Media item={item} />
      <Origins origins={item.origins} />
    </>
  );
}
/** A look's option as its answer (T239): the rec is Good (a look with a branch merges on it), another its own words. */
export const lookAnswer = (l: Look, o: string) => (o === l.rec ? 'Good' : o);

/** A look's what, its own options as a lettered list (T239, T238; a tap on a row is `onPick`), its pictures, the branch
 *  it was checked on, its links. */
function LookContent({ item, onPick }: { item: LookItem; onPick?: (o: string) => void }) {
  const l = item.l;
  return (
    <>
      <p className="type-body">{l.what}</p>
      {l.options?.length ? <>
        <OptionList options={l.options} rec={l.rec} onPick={onPick} label="The options" />
        {l.rec && <p className={'type-caption ' + faint}>The recommended option answers Good.</p>}
      </> : null}
      <Media item={item}>
        {l.branch && <p className={'type-caption ' + faint}>Checked on {l.branch}{l.verifiedAt ? ' at ' + l.verifiedAt.slice(0, 7) : ''}</p>}
      </Media>
      <Origins origins={item.origins} />
    </>
  );
}
const optionsOf = (d: Decision) => (d.options?.length ? d.options : ['Yes', 'No']);

/** One choice of several, held until Send: picked, it shows active (levain's Button) and says so (aria-pressed). */
function Pick({ options, value, onPick, label }: { options: string[]; value: string | null; onPick: (o: string) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2xs">
      {options.map(o => <Button key={o} size="sm" variant="outline" active={o === value} aria-pressed={o === value} onClick={() => onPick(o)}>{o}</Button>)}
    </div>
  );
}

type PairSlot = Extract<Slot, { kind: 'pair' }>;
type Send = (answers: { id: string; text: string }[]) => Promise<boolean>;

/**
 * A visual decision's dialogs (T46, D304): the look's, then its decide's, two steps. Step 1 picks the look's verdict
 * (its own notes) and Next holds it; step 2 picks the decide's option (its own notes), and Send sends both in one
 * `answers` batch. The held verdict is kept (a draft, like notes), so closing after step 1 and reopening lands on step 2,
 * with Back to the look.
 *
 * On levain's dialog stack (T54, D328): the look in front with the decide behind it, in the pile; Next sends the look
 * away and brings the decide forward, Back brings the look back. The motion, the overlay, focus and Escape are the
 * stack's. The pair's card is the stack's `cardId`: whichever dialog is in front when it opens grows out of the card,
 * and whichever closes last collapses into it. Any close (Escape, outside, ✕) closes the whole pair.
 */
export function PairDialog({ pair, open, onClose, send, project }: { pair: PairSlot; open: boolean; onClose: () => void; send: Send; project: string }) {
  const { look, decide } = pair;
  const held = useDraft(project, look.id + '#verdict');
  const lookNotes = useDraft(project, look.id), decideNotes = useDraft(project, decide.id);
  const [step, setStep] = useState(() => pairStart(held[0]));
  // each opening starts at the first step not yet answered
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) { setWasOpen(open); if (open) setStep(pairStart(held[0])); }
  const of = (n: number) => `${n + 1} of ${PAIR_STEPS.length}`;
  const ids = pairIds(pair.id);
  const dialog = (id: string, it: Item, n: number, children: ReactNode) => ({
    id, number: `${it.id} · ${of(n)}`, title: it.title, markers: itemMarkers(it), children,
    kind: { label: <StatusLabel status={it.kind === 'decide' && it.d.blocks ? 'stack-blocks' : 'stack'}>{KIND[it.kind].label}</StatusLabel> },
  });
  const steps = [
    dialog(ids.look, look, 0, <LookStep look={look} held={held} notes={lookNotes} label={of(0)} onNext={v => { held[1](v); setStep(1); }} />),
    dialog(ids.decide, decide, 1, <DecideStep decide={decide} notes={decideNotes} label={of(1)} onBack={() => setStep(0)}
      onSend={async (option, words) => {
        const ok = await send(pairAnswers({ look: look.id, decide: decide.id }, { verdict: held[0], notes: lookNotes[0] }, { option, notes: words }));
        if (ok) { held[2](); lookNotes[2](); decideNotes[2](); }
        return ok;
      }} />),
  ];
  return <StatusCardDialogStack dialogs={pairStack(steps, step, open)} onClose={onClose} cardId={pair.id} />;
}

/** A step's content, named for assistive technology ("Step 1 of 2: Look L8"), scrolling between the header and its
 *  actions (T87). Focus is the stack's: its front takes it. */
function Step({ name, children, actions }: { name: string; children: ReactNode; actions: ReactNode }) {
  return (
    // the region holds both; it draws no box (contents), so its body and actions sit in the dialog's column (T87)
    <section aria-label={name} data-dialog-step className="contents">
      {/* the same name on the content too, as a group: a browser that drops a display: contents element's role (older
          Safari) still names the step */}
      <div data-dialog-scroll role="group" aria-label={name} className="space-y-sm">{children}</div>
      <div className="space-y-sm" data-dialog-actions>{actions}</div>
    </section>
  );
}

function LookStep({ look, held, notes, label, onNext }: { look: LookItem; held: Draft; notes: Draft; label: string; onNext: (verdict: string) => void }) {
  const [verdict, setVerdict] = useState<string | null>(held[0] || null);
  const can = !!verdict && !needsWords(verdict, notes[0]);
  return (
    <Step name={`Step ${label}: Look ${look.id}`} actions={<>
      <Pick label="The look" options={['Good', 'Needs work']} value={verdict} onPick={setVerdict} />
      <TextArea id="look-notes" label="Notes (they go with the verdict)" rows={2} value={notes[0]} onChange={e => notes[1](e.target.value)} />
      <div className="flex items-center gap-sm">
        <Button size="sm" disabled={!can} onClick={() => verdict && can && onNext(verdict)}>Next</Button>
        <span className={'type-caption ' + faint}>{!verdict ? 'Pick a verdict on the look' : can ? 'Then the decision' : NEEDS_WORDS}</span>
      </div>
    </>}>
      <LookContent item={look} />
    </Step>
  );
}

/**
 * Step 2: the decide's options and the lone decide's own-words box (T78, D-pairwords). Its words are the option's notes
 * when one is picked; with none, they're the decide's answer. The step's Send, the only one (the box's own is hidden),
 * sends the one paired batch with the look's held verdict.
 */
function DecideStep({ decide, notes, label, onBack, onSend }: { decide: DecideItem; notes: Draft; label: string; onBack: () => void; onSend: (option: string | null, words: string) => Promise<boolean> }) {
  const [option, setOption] = useState<string | null>(null);
  const can = pairCanSend(option, notes[0]);
  return (
    <Step name={`Step ${label}: Decide ${decide.id}`} actions={<>
      {decide.d.options?.length
        ? <LetterButtons label="The decision" options={decide.d.options} rec={decide.d.rec} picked={option} onPick={setOption} />
        : <Pick label="The decision" options={optionsOf(decide.d)} value={option} onPick={setOption} />}
      <Comment label="Or answer in your own words" draft={notes} />
      <div className="flex items-center gap-sm">
        <Button size="sm" variant="ghost" onClick={onBack}>Back</Button>
        <Button size="sm" disabled={!can} onClick={() => can && void onSend(option, notes[0])}>Send</Button>
        {!can && <span className={'type-caption ' + faint}>{needsWords(option, notes[0]) ? NEEDS_WORDS : 'Pick an option or answer in your own words to send both'}</span>}
      </div>
    </>}>
      <DecideContent item={decide} picked={option} onPick={setOption} />
    </Step>
  );
}

/** An item's whole content in its dialog, with its answers. `answer` posts and reports success. */
export function ItemBody({ item, answer, project }: { item: Item; answer: (text: string) => Promise<boolean>; project: string }) {
  // kept in the browser until sent, so a reload onto a new version doesn't lose it; an answer button sends it too
  const draft = useDraft(project, item.id);
  // "Needs work" with an empty box sends nothing: it asks for the words, in the box (T113)
  const box = useRef<HTMLTextAreaElement>(null);
  const [asked, setAsked] = useState(false);
  const hint = asked && !draft[0].trim() ? NEEDS_WORDS : undefined;
  const press = async (word: string) => {
    if (needsWords(word, draft[0])) { setAsked(true); box.current?.focus(); return; }
    if (await answer(withNotes(word, draft[0]))) draft[2]();
  };
  if (item.kind === 'decide') {
    const d = item.d;
    return (
      <>
        <DialogBody><DecideContent item={item} onPick={o => void press(o)} /></DialogBody>
        <div className="space-y-sm" data-dialog-actions>
          {d.options?.length
            ? <LetterButtons label="The decision" options={d.options} rec={d.rec} onPick={o => void press(o)} />
            : <div className="flex flex-wrap gap-2xs">
                {optionsOf(d).map(o => <Button key={o} size="sm" variant={o === d.rec ? 'primary' : 'outline'} onClick={() => void press(o)}>{o}</Button>)}
              </div>}
          <Comment label="Or answer in your own words" onSend={answer} draft={draft} hint={hint} box={box} />
        </div>
      </>
    );
  }
  if (item.kind === 'look') {
    return (
      <>
        <DialogBody><LookContent item={item} onPick={item.l.options?.length ? o => void press(lookAnswer(item.l, o)) : undefined} /></DialogBody>
        <div className="space-y-sm" data-dialog-actions>
          <div className="flex flex-wrap gap-2xs">
            {/* a look's own choices (T239) by their letters (T238): the rec's answers Good, another its own words */}
            {item.l.options?.length
              ? <LetterButtons label="The look" options={item.l.options} rec={item.l.rec} onPick={o => void press(lookAnswer(item.l, o))} />
              : <Button size="sm" variant="outline" onClick={() => void press('Good')}>Good</Button>}
            <Button size="sm" variant="outline" onClick={() => void press('Needs work')}>Needs work</Button>
          </div>
          <Comment label="Or say what you see" onSend={answer} draft={draft} hint={hint} box={box} />
        </div>
      </>
    );
  }
  const r = item.r;
  return (
    <>
    <DialogBody>
      <p className="type-body">{r.what}</p>
      {r.note && <p className={'type-body-sm whitespace-pre-line ' + muted}>{r.note}</p>}
      <ol className="space-y-2xs">
        {r.commands.map((c, i) => (
          <li key={i} className="flex items-start gap-2xs">
            <code className="type-code min-w-0 flex-1 overflow-x-auto rounded-[var(--radius-md)] bg-[var(--color-surface-section)] px-xs py-2xs">
              {/* wraps only at spaces: every word stays whole */}
              {c.split(' ').map((w, j) => <Fragment key={j}>{j ? ' ' : ''}<span className="whitespace-nowrap">{w}</span></Fragment>)}
            </code>
            <Button size="icon" variant="ghost" Icon={Copy} iconOnly aria-label={'Copy command ' + (i + 1)} onClick={() => void navigator.clipboard?.writeText(c)} />
          </li>
        ))}
      </ol>
      <Media item={item} />
    </DialogBody>
    <div className="space-y-sm" data-dialog-actions>
      <div className="flex flex-wrap gap-2xs">
        {/* a permission prompt answers with its own words (Allow / Deny, HF6), else the run is Done */}
        {(r.options?.length ? r.options : ['Done']).map(o => <Button key={o} size="sm" variant="outline" onClick={() => void press(o)}>{o}</Button>)}
        {r.commands.length > 1 && <Button size="sm" variant="ghost" Icon={Copy} onClick={() => void navigator.clipboard?.writeText(r.commands.join('\n'))}>Copy all</Button>}
      </div>
      <Comment label={r.options?.length ? 'Notes, or deny in your own words: ' + (r.member ?? 'the member') + ' is told why' : 'Or say what happened'} onSend={answer} draft={draft} hint={hint} box={box} />
    </div>
    </>
  );
}
