// The designer's items (decide, look, run): what each says, how it is answered, and its markers on a card.
import { Button, StatusCardDialogStack, TextArea, type ImageCompareImage, type StatusMarker } from '@levain/ui-react';
import { motion as motionFor } from '@levain/tokens';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Check, Copy, ExternalLink, Image as ImageIcon, Link2, Pause, Play } from 'lucide-react';
import { Fragment, useContext, useRef, useState, type ReactNode, type Ref } from 'react';
import type { BoardState, Decision, Link, Look, Origin, Run } from '../../core/types';
import { attachmentSrc, imageSrc, isImage, isRecording, isText } from './api';
import { TextChip } from './TextChip';
import { DialogBody, useKeyboardLift } from './dialog';
import { ImageThumb } from './ImageViewer';
import { VideoThumb } from './VideoThumb';
import { originHead } from './origins';
import { day } from './time';
import { StatusLabel } from './ly1/status';
import { NEEDS_WORDS, WRITE_FIRST, PAIR_STEPS, lookEnds, lookOnly, needsWords, pairAnswers, pairCanSend, pairIds, pairStack, pairStart, withNotes } from './pairs';
import { useDraft } from './update';
import { Markdown } from './markdown';
import { PrLine } from './pr';
import { ConceptIntent, LookConcepts } from './concepts';
import { LetterButtons, letterOf, OptionList, recOf } from './options';
import { ImageField } from './ly1/TodoDialog';
import { ShapeContext } from './ly1/shape/context';
import { IdeaChip } from './ly1/shape/IdeaChip';
import { toPrototype, type Carried } from './ly1/shape/arriving';
import { StudyAnswer, studyRows } from './ly1/shape/StudyAnswers';
import { closes } from './windows';

/** A run, with the machine its commands run on ("your Mac", T841), when the PM named one. */
export type RunItem = Run & { where?: string };
/** `origins`: the designer's cards a decide or look answers (T73, core/board/origins.mjs), from the state. */
export type Item = (
  | { kind: 'decide'; id: string; title: string; d: Decision }
  | { kind: 'look'; id: string; title: string; l: Look; /** the idea whose prototype it shows (T872): its verdict is given on the prototype's card there, nowhere else */ prototype?: string }
  | { kind: 'run'; id: string; title: string; r: RunItem }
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
    // T420: an image card's look also shows the picture in the real card at phone size, and a still of a page link
    if (it.l.phone && isImage(it.l.phone)) out.push({ label: 'Phone', src: it.l.phone });
    if (it.l.still && isImage(it.l.still)) out.push({ label: 'Still', src: it.l.still });
    if (it.l.target && isImage(it.l.target) && !paired) out.push({ label: targetLabel(it.l), src: it.l.target });
  }
  const rec = recordingOf(it);
  for (const l of linksOf(it)) if (isImage(l.url) && !sameFile(l.url, rec) && !paired?.srcs.some(p => sameFile(p, l.url)) && !out.some(o => o.src.replace(/^file:\/\//, '') === l.url.replace(/^file:\/\//, ''))) out.push({ label: l.name || 'Image', src: l.url });
  return out;
}

/** T420 review 2: an image card's phone capture and still are shown whole (a portrait phone cropped to the landscape
 *  thumbnail hid what it is for: the text and the crop at phone size), at the thumbnail's width and their own height. */
export const wholeImage = (it: Item, src: string) => it.kind === 'look' && (src === it.l.phone || src === it.l.still);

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

/* ---------------- an item's idea (T539, the new shape) ---------------- */

/** The codes a text leads with (core/board/progress.mjs leadingCodes's shape): "T520 · Light fades" → T520,
 *  "T522, T523 queued" → T522 and T523; a code mid-sentence ("Bridges fade like T520") is none. */
// A copy of core/board/progress.mjs's leadingCodes grammar (CODE and the lead-in): a change to one is made to both.
const LEAD = /^(?:\s*(?:[·,+&/]|and)?\s*)([A-Z]{1,4}\d+[a-z]?)(?![A-Za-z0-9])/;
function leadingCodes(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  for (let m = LEAD.exec(rest); m; m = LEAD.exec(rest)) { out.push(m[1]); rest = rest.slice(m[0].length); }
  return out;
}
/** The code an item's id carries after its kind ("L-T520" → T520, "D-Q715colour" → Q715colour's Q715, "R-T519cap"). */
const idCode = (id: string) => /^(?:[A-Z]+-)?([A-Z]{1,4}\d+)([a-z]*)/.exec(id);
/**
 * The idea one of Your work's items belongs to: the first card its origins name (T73, core/board/origins.mjs) that has
 * an idea (`cardIdea`); else the code its id carries, or a code its title leads with, that is a card with an idea, or
 * an idea itself ("L-T520", "T520 · Light fades", "D-Q715colour"): a run and a decide about an idea carry no origins.
 * A code inside the title's sentence names nothing (T560): "Should bridges fade like T520?" is about the bridges.
 * None: a quick task.
 */
export function itemIdea(state: Pick<BoardState, 'cardIdea' | 'ideas'>, it: { id: string; title?: string; origins?: Origin[] }): string | undefined {
  const ideas = new Set((state.ideas ?? []).map(i => i.id));
  const id = idCode(it.id);
  const named = [...(id ? [id[1] + id[2], id[1]] : []), ...leadingCodes(it.title ?? '').flatMap(c => [c, c.replace(/[a-z]$/, '')])];
  for (const c of [...(it.origins ?? []).map(o => o.code), ...named]) {
    const of = state.cardIdea?.[c] ?? (ideas.has(c) ? c : undefined);
    if (of) return of;
  }
  return undefined;
}
/** The release Cut (core/release.mjs cutRun): the whole release's, so it names no idea and isn't a quick task. */
export const isCut = (it: { kind: string; id: string }) => it.kind === 'run' && it.id.startsWith('R-cut-');
/** The number an item shows. A report's (T1083) says nothing to the designer, so it is under the report's own Details. */
export const numberOf = (it: Item) => (it.kind === 'run' && it.r.auto === 'feedback' ? undefined : it.id);
/** What an item is, over its title: a report has nothing to run (T1083). */
export const kindOf = (it: Item) => (it.kind === 'run' && it.r.auto === 'feedback' ? 'Report' : KIND[it.kind].label);
/** A slot's idea: an item's, or a pair's look's, else its decide's. */
export const slotIdea = (state: Pick<BoardState, 'cardIdea' | 'ideas'>, s: Slot) =>
  (s.kind === 'pair' ? itemIdea(state, s.look) ?? itemIdea(state, s.decide) : itemIdea(state, s));

const stopPress = (e: Event) => e.stopPropagation();
const ownPress = (el: HTMLElement | null) => { el?.addEventListener('pointerdown', stopPress); };

/** An item's idea as its chip (IdeaChip: a tap shows that idea), "quick task" with none, nothing for the release Cut;
 *  and nothing on the board without the new shape. `meta`: off a card's top line, where the chip's look has to be given. */
export function ItemIdea({ it, meta }: { it: Item; meta?: boolean }) {
  const shape = useContext(ShapeContext);
  if (!shape || isCut(it)) return null;
  // the chip's press is its own: a stack card opens on framer's tap (a native pointerdown on the card), which a React
  // stopPropagation doesn't reach, so the press stops here, natively, before the card hears it
  const chip = <span className="contents" ref={ownPress}><IdeaChip idea={itemIdea(shape.state, it)} /></span>;
  return meta ? <span className="meta idea-meta" data-item-idea>{chip}</span> : chip;
}
/** Whether an item has an idea whose chat its answer goes to (the new shape only). */
function useItemIdea(it: Item) {
  const shape = useContext(ShapeContext);
  return shape ? itemIdea(shape.state, it) : undefined;
}
/** The dialog's last quiet line: where the answer goes. Only on an item with an idea. */
function ToChat({ item, children }: { item: Item; children: ReactNode }) {
  return useItemIdea(item) ? <p className={'type-caption m-0 ' + muted} data-to-chat>{children}</p> : null;
}
/** The new shape is on the page (its root is drawn before any dialog opens): a marker can't ask the context. */
const inShape = () => typeof document !== 'undefined' && typeof document.querySelector === 'function' && !!document.querySelector('[data-shape]');

export function itemMarkers(it: Item): StatusMarker[] {
  const m: StatusMarker[] = [];
  // its idea, first (T539): the chip, or "quick task"
  const report = kindOf(it) === 'Report';
  if (inShape() && !isCut(it) && !report) m.push({ label: <ItemIdea it={it} meta /> });
  if (isSample(it.kind === 'decide' ? it.d : it.kind === 'look' ? it.l : it.r)) m.push(SAMPLE);
  if (it.kind === 'decide' && it.d.blocks) m.push({ label: 'blocks ' + it.d.blocks, tone: 'accent', title: 'Blocks ' + it.d.blocks });
  if (it.kind === 'decide' && it.d.options?.length) m.push({ label: it.d.options.length + ' options' });
  if (it.kind === 'look' && it.l.options?.length) m.push({ label: it.l.options.length + ' options' });
  if (it.kind === 'run' && !report) m.push({ label: it.r.commands.length + (it.r.commands.length === 1 ? ' command' : ' commands') });
  const imgs = imagesOf(it).length, links = linksOf(it).filter(l => !isImage(l.url)).length;
  if (imgs) m.push({ icon: ImageIcon, label: String(imgs), title: imgs + (imgs === 1 ? ' image' : ' images') });
  if (links) m.push({ icon: Link2, label: String(links), title: links + (links === 1 ? ' link' : ' links') });
  return m;
}

/**
 * T302 (D-T302): on a large screen (xl, 1280 px and up) a look's window widens (LOOK_WIDTH) and its pictures grow with
 * it: the thumbnail becomes the image whole, at its own aspect, as wide as the window allows and no taller than
 * LARGE_HEIGHT, so a lone look's "Checked on" line, its links and its actions show without scrolling (T302 review 1).
 * A look with a recording keeps its screenshot a thumbnail: the recording is the big picture. Below xl (the phone and
 * smaller desktops) nothing changes.
 */
// Measured on the PC (T302 review 1): at 1440 x 900 and 1920 x 1080 alike, a lone look's window holds everything with
// its picture capped at the screen less 34rem (21 px to spare; 36rem left 53), so the cap is that, not a share of the
// screen; floored at the thumbnail's 6rem. A recording look's window also holds the thumbnail row and the Play button:
// its recording is capped at the screen less 45rem (it fits at 1920 x 1080, as on main), but never below main's
// 20.25rem (324 px) height, so at 1440 x 900 it scrolls as main's does there rather than shrink.
const LARGE_HEIGHT = 'xl:max-h-[max(6rem,calc(100dvh_-_34rem))]';
const REC_HEIGHT = 'xl:max-h-[max(20.25rem,calc(100dvh_-_45rem))]';
const LARGE_THUMB = ' xl:w-auto xl:max-w-full';
const LARGE_IMAGE = ` xl:h-auto xl:w-auto xl:max-w-full ${LARGE_HEIGHT} xl:object-contain`;
/** A look's window's max width (levain's StatusCardDialog `width`): --rm-look-width, which board.css widens from xl up
 *  (T302); levain's own 40rem below it, and the phone's sheet takes no width at all. */
export const LOOK_WIDTH = 'var(--rm-look-width, 40rem)';

/**
 * An image in a dialog (BOARD.md, "Opening"): a small thumbnail of one fixed size with its label; a tap opens the
 * full image in a new tab, or in the Home Screen app and at phone widths in the board's viewer (T111, ImageViewer).
 * If the server can't give it, its path as text. `compare`: the viewer opens this pair instead (lookPair). `large`: a
 * look's, which grows from xl up (T302). `whole`: the thumbnail's width at the image's own height, never cropped and
 * never grown (wholeImage), so at 1440 it sits in the After's row and the row is no taller.
 */
function Picture({ label, src, from = imageSrc, compare, caption = true, large, whole }: { label: string; src: string; from?: (src: string) => string; compare?: [ImageCompareImage, ImageCompareImage]; caption?: boolean; large?: boolean; whole?: boolean }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <p className={'type-caption break-all ' + muted}>{label}: {src}</p>;
  // a long paste kept as a file (T654): its chip, which opens the text
  if (isText(src)) return <TextChip as="div" src={from(src)} label={label} />;
  // a to-do's screen recording (T229): its first frame with a play mark and length
  if (isRecording(src)) return (
    <span className="block w-32 shrink-0 space-y-3xs">
      <VideoThumb src={from(src)} label={label} className="block" />
      <span className={'type-caption block truncate ' + muted}>{label}</span>
    </span>
  );
  return (
    <ImageThumb src={from(src)} label={label} title={`Open "${label}" in a new tab`} compare={compare} className={'block w-32 shrink-0 space-y-3xs' + (large ? LARGE_THUMB : '')}>
      <img src={from(src)} alt={label} onError={() => setBroken(true)}
        className={(whole ? 'h-auto' : 'h-24') + ' w-32 rounded-[var(--radius-md)] border border-[var(--color-border-subtle)] bg-[var(--color-surface-section)]' + (whole ? '' : ' object-cover object-top' + (large ? LARGE_IMAGE : ''))} />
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
type Images = [string[], (v: string[]) => void, () => void];

/** An answer's images (T396, after T382's Needs work), kept in the browser until sent as its words are (a draft, one
 *  path a line). */
function useImages(project: string, id: string): Images {
  const [v, set, clear] = useDraft(project, id + '#images');
  return [v ? v.split('\n') : [], l => set(l.join('\n')), clear];
}
/** The images part under an answer's notes (T396): To do's ImageField (pick, paste or drop; the photo picker on the
 *  phone), images only, as a question's. They go with whichever answer is sent. */
const AnswerImages = ({ images: [list, set], onBusy }: { images: Images; onBusy: (b: boolean) => void }) =>
  <ImageField images={list} onImages={set} onBusy={onBusy} holds="An answer" />;
/** The line while an image is still on its way: every answer waits for it. */
const WAITING = 'Waiting for the images';

/** The comment box and Send, which becomes "Sent" in place. With no `onSend`, the box alone: its caller's Send sends it
 *  (the paired decide step, T78). `hint`: a line under the box (T113's "Say what needs work"); `box`: the box itself,
 *  for its caller to focus; `children`: the answer's images (T396), between the box and Send; `busy`: one is uploading. */
function Comment({ label, onSend, draft: [text, setText, clear], hint, box, busy, children }: { label: string; onSend?: (text: string) => Promise<boolean>; draft: Draft; hint?: string; box?: Ref<HTMLTextAreaElement>; busy?: boolean; children?: ReactNode }) {
  const reduce = useReducedMotion();
  const [sent, setSent] = useState(false);
  return (
    <div className="space-y-2xs">
      <TextArea ref={box} id="comment" label={label} rows={2} value={text} onChange={e => setText(e.target.value)} helperText={hint} />
      {children}
      {onSend && <motion.div layout transition={motionFor('shift', reduce)} className="inline-flex">
        <AnimatePresence mode="popLayout" initial={false}>
          {sent ? (
            <motion.span key="sent" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: motionFor('contentIn', reduce) }} className={'type-label inline-flex items-center gap-3xs ' + muted}><Check size={14} /> Sent</motion.span>
          ) : (
            <motion.span key="send" exit={{ opacity: 0, transition: motionFor('contentOut', reduce) }}>
              <Button size="sm" variant="outline" disabled={!text.trim() || busy} onClick={async () => { if (await onSend(text.trim())) { clear(); setSent(true); } }}>Send</Button>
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
  // T302: from xl up the cap is lifted, the recording as wide as the look's window, no taller than REC_HEIGHT
  const frame = `block aspect-video w-full rounded-[var(--radius-md)] border border-[var(--color-border-subtle)] bg-[var(--color-surface-section)] object-contain ${REC_HEIGHT}`;
  return (
    <figure className="max-w-xl space-y-3xs xl:max-w-none" data-recording>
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
 *  or more of that kind (T229: a recording beside the screenshots; T654: a pasted text). */
export function pictureLabel(code: string, images: string[], i: number) {
  const kind = (x: string) => (isText(x) ? 'pasted text' : isRecording(x) ? 'recording' : 'screenshot');
  const mine = images.filter(x => kind(x) === kind(images[i]));
  return `${code} ${kind(images[i])}${mine.length > 1 ? ' ' + (mine.indexOf(images[i]) + 1) : ''}`;
}

/** A study look's page (T297): its link, which the card opens as its one button rather than a pill among its links. */
export const studyLink = (it: Item) => (it.kind === 'look' && it.l.study === true ? it.l.link : undefined);

/** An item's recording (a motion look's, T221), its pictures, then `children`, then its links. */
function Media({ item, children }: { item: Item; children?: ReactNode }) {
  const rec = recordingOf(item), study = studyLink(item);
  const imgs = imagesOf(item), links = linksOf(item).filter(l => !isImage(l.url) && !sameFile(l.url, rec) && l.url !== study), pair = lookPair(item);
  return (
    <>
      {rec && <Recording src={rec} poster={item.kind === 'look' && isImage(item.l.screenshot) ? item.l.screenshot : undefined} />}
      {imgs.length > 0 && (
        <div className="flex flex-wrap items-start gap-sm">
          {/* D-T242label: a look's screenshot (its After) has no word under it; its alt and the slider still name it */}
          {imgs.map(i => <Picture key={i.src} {...i} compare={pair?.srcs.includes(i.src) ? pair.compare : undefined}
            caption={!(item.kind === 'look' && i.src === item.l.screenshot)} whole={wholeImage(item, i.src)}
            large={item.kind === 'look' && !rec && !wholeImage(item, i.src)} />)}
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
      <Markdown text={item.d.q} />
      {/* in a box of its own (T560): the list's own m-0 would cancel the dialog's gap under it (space-y-sm's margin), and
          the line after it would sit at the options' spacing */}
      {item.d.options?.length ? <div data-decide-options><OptionList options={item.d.options} rec={item.d.rec} picked={picked} onPick={onPick} label="The options" /></div> : null}
      {rec && <p className={'type-body-sm ' + muted}>PM recommends: {rec}</p>}
      <Media item={item} />
      {item.d.pr && <PrLine pr={item.d.pr} />}
      <Origins origins={item.origins} />
      <ToChat item={item}>This changes what the game does, so it asks. Your answer and any reply go into the feature’s chat.</ToChat>
    </>
  );
}
/** A look's option as its answer (T239): the rec is Good (a look with a branch merges on it), another its own words. */
export const lookAnswer = (l: Look, o: string) => (o === l.rec ? 'Good' : o);

/** A look's what, its own options as a lettered list (T239, T238; a tap on a row is `onPick`), its pictures, the branch
 *  it was checked on, its concepts (T509: a design-intent change at the top, each diff after the pictures), its links. */
function LookContent({ item, onPick, says = 'The recommended option answers Good.' }: { item: LookItem; onPick?: (o: string) => void; /** what a press does, under the options */ says?: string }) {
  const l = item.l;
  return (
    <>
      <ConceptIntent concepts={l.concepts} />
      <Markdown text={l.what} />
      {l.options?.length ? <>
        <OptionList options={l.options} rec={l.rec} onPick={onPick} label="The options" />
        {(l.rec || item.prototype) && says && <p className={'type-caption ' + faint}>{says}</p>}
      </> : null}
      <Media item={item}>
        {l.study && l.link && <Button size="sm" variant="outline" Icon={ExternalLink} href={l.link} external data-study>Open the study</Button>}
        {l.branch && <p className={'type-caption ' + faint}>Checked on {l.branch}{l.verifiedAt ? ' at ' + l.verifiedAt.slice(0, 7) : ''}</p>}
      </Media>
      <LookConcepts concepts={l.concepts} />
      {l.pr && <PrLine pr={l.pr} />}
      <Origins origins={item.origins} />
      <ToChat item={item}>Your answer posts into the feature’s chat.</ToChat>
    </>
  );
}
const optionsOf = (d: Decision) => (d.options?.length ? d.options : ['Yes', 'No']);
/** An item's answers as its full card offers them (T804, for its For you card's buttons): each one's words, its letter
 *  when it has one, whether it's the recommendation, and what it sends (ItemBody's press); `answer: null` needs words
 *  (Needs work), so the full card opens for them. */
export type Choice = { label: string; answer: string | null; letter?: string; rec?: boolean };
/** A For you press that didn't go (T804), said on its full card: refused or lost (`why`), or withdrawn by opening the
 *  card while it waited. `key` is the stack's key (an item's id, or answer-<id>). */
/** `turn`: a Make in a chat's window (T1053), pressed on that turn: its notice goes once the chat has a newer one. */
export type Failed = { key: string; label: string; why: string; withdrawn?: boolean; turn?: string };
export const failedText = (f: Failed) => f.withdrawn ? `“${f.label}” wasn’t sent. Answer it here.` : `“${f.label}” didn’t go: ${f.why}${f.turn ? '' : ' Answer again here.'}`;
const NEEDS_WORK = 'Needs work';
export function choicesOf(it: Item): Choice[] {
  const lettered = (options: string[], rec: string | undefined, sends: (o: string) => string | null) => {
    const named = recOf(rec, options);
    return options.map((o, i) => ({ label: o, letter: letterOf(i), answer: sends(o), rec: o === named }));
  };
  if (it.kind === 'decide') return it.d.options?.length ? lettered(it.d.options, it.d.rec, o => o) : optionsOf(it.d).map(o => ({ label: o, answer: o, rec: o === it.d.rec }));
  if (it.kind === 'look') {
    if (it.prototype) return [];
    // Needs work needs words, so it opens the full card; a look whose own options name it has it once, in its place
    const own: Choice[] = it.l.options?.length ? lettered(it.l.options, it.l.rec, o => (o === NEEDS_WORK ? null : lookAnswer(it.l, o))) : [{ label: 'Good', answer: 'Good' }];
    return own.some(c => c.label === NEEDS_WORK) ? own : [...own, { label: NEEDS_WORK, answer: null }];
  }
  // a report on Ringmaster (T1083): its first button takes the designer's sentence, so it opens the full card's box
  return (it.r.options?.length ? it.r.options : ['Done']).map((o, i) => ({ label: o, answer: it.r.auto === 'feedback' && !i ? null : o }));
}

/** One choice of several, held until Send: picked, it shows active (levain's Button) and says so (aria-pressed). */
function Pick({ options, value, onPick, label, off, caption }: { options: string[]; value: string | null; onPick: (o: string) => void; label: string; off?: string; caption?: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2xs">
      {options.map(o => <Button key={o} size="sm" variant="outline" active={o === value} aria-pressed={o === value} disabled={o === off} onClick={() => onPick(o)}>{o}</Button>)}
      {off && caption && <span className={'type-caption ' + faint}>{caption}</span>}
    </div>
  );
}

type PairSlot = Extract<Slot, { kind: 'pair' }>;
type Send = (answers: { id: string; text: string; images?: string[] }[]) => Promise<boolean>;

/**
 * A visual decision's dialogs (T46, D304): the look's, then its decide's, two steps. Step 1 picks the look's verdict
 * (its own notes) and Next holds it; step 2 picks the decide's option (its own notes), and Send sends both in one
 * `answers` batch. The held verdict is kept (a draft, like notes), so closing after step 1 and reopening lands on step 2,
 * with Back to the look. Needs work with its words is the whole answer (T315): step 1's Send writes the look's alone,
 * and the decide goes with it, withdrawn by the server in the same write (T325).
 *
 * On levain's dialog stack (T54, D328): the look in front with the decide behind it, in the pile; Next sends the look
 * away and brings the decide forward, Back brings the look back. The motion, the overlay, focus and Escape are the
 * stack's. The pair's card is the stack's `cardId`: whichever dialog is in front when it opens grows out of the card,
 * and whichever closes last collapses into it. Any close (Escape, outside, ✕) closes the whole pair.
 */
export function PairDialog({ pair, open, onClose, send, project, gone }: { pair: PairSlot; open: boolean; onClose: () => void; send: Send; project: string; gone?: ReactNode }) {
  const { look, decide } = pair;
  const held = useDraft(project, look.id + '#verdict');
  const lookNotes = useDraft(project, look.id), decideNotes = useDraft(project, decide.id);
  const lookImages = useImages(project, look.id), decideImages = useImages(project, decide.id);
  const [step, setStep] = useState(() => pairStart(held[0]));
  // each opening starts at the first step not yet answered
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) { setWasOpen(open); if (open) setStep(pairStart(held[0])); }
  const of = (n: number) => `${n + 1} of ${PAIR_STEPS.length}`;
  const ids = pairIds(pair.id);
  // T302: both steps take the look's width, so the stack (its width is the front's) doesn't jump at Next or Back
  const dialog = (id: string, it: Item, n: number, children: ReactNode) => ({
    id, width: LOOK_WIDTH, number: `${it.id} · ${of(n)}`, title: it.title, markers: itemMarkers(it), children,
    kind: { label: <StatusLabel status={it.kind === 'decide' && it.d.blocks ? 'stack-blocks' : 'stack'}>{kindOf(it)}</StatusLabel> },
  });
  const steps = [
    dialog(ids.look, look, 0, <LookStep look={look} held={held} notes={lookNotes} images={lookImages} label={of(0)} gone={gone} onNext={v => { held[1](v); setStep(1); }}
      onSend={async verdict => {
        // Needs work's images (T382) go with it
        const ok = await send(lookOnly(look.id, verdict, lookNotes[0], lookImages[0]));
        if (ok) { held[2](); lookNotes[2](); lookImages[2](); }
        return ok;
      }} />),
    dialog(ids.decide, decide, 1, <DecideStep decide={decide} gone={gone} notes={decideNotes} images={decideImages} label={of(1)} onBack={() => setStep(0)}
      onSend={async (option, words) => {
        // each half carries its own images (T396): the look's, held from step 1, and the decide's
        const ok = await send(pairAnswers({ look: look.id, decide: decide.id }, { verdict: held[0], notes: lookNotes[0], images: lookImages[0] }, { option, notes: words, images: decideImages[0] }));
        if (ok) { held[2](); lookNotes[2](); decideNotes[2](); lookImages[2](); decideImages[2](); }
        return ok;
      }} />),
  ];
  return <StatusCardDialogStack dialogs={pairStack(steps, step, open)} onClose={closes(gone ? 'gone-item' : 'pair', onClose)} cardId={pair.id} />;
}

/** A step's content, named for assistive technology ("Step 1 of 2: Look L8"), scrolling between the header and its
 *  actions (T87). Focus is the stack's: its front takes it. */
function Step({ name, children, actions }: { name: string; children: ReactNode; actions: ReactNode }) {
  useKeyboardLift();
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

/** Step 1: the look's verdict. Good goes on to the decide (Next); Needs work, with its words, sends from here (T315).
 *  Images under the notes (T382, T396: Add image, a paste or a drop) go with the verdict either way: Needs work's Send
 *  takes them now, Good's at step 2's Send. Send and Next wait while one is still uploading. */
function LookStep({ look, held, notes, images, label, onNext, onSend, gone }: { look: LookItem; held: Draft; notes: Draft; images: Images; label: string; onNext: (verdict: string) => void; onSend: (verdict: string) => Promise<boolean>; gone?: ReactNode }) {
  const [verdict, setVerdict] = useState<string | null>(held[0] || null);
  const [busy, setBusy] = useState(false);
  const ends = lookEnds(verdict);
  const can = !!verdict && !needsWords(verdict, notes[0]) && !busy;
  return (
    <Step name={`Step ${label}: Look ${look.id}`} actions={gone ?? <>
      <Pick label="The look" options={['Good', 'Needs work']} value={verdict} onPick={setVerdict} off={notes[0].trim() ? undefined : 'Needs work'} caption={WRITE_FIRST} />
      <TextArea id="look-notes" label="Notes (they go with the verdict)" rows={2} value={notes[0]} onChange={e => notes[1](e.target.value)} />
      <AnswerImages images={images} onBusy={setBusy} />
      <div className="flex items-center gap-sm">
        {ends
          ? <Button size="sm" disabled={!can} onClick={() => verdict && can && void onSend(verdict)}>Send</Button>
          : <Button size="sm" disabled={!can} onClick={() => verdict && can && onNext(verdict)}>Next</Button>}
        <span className={'type-caption ' + faint}>{!verdict ? 'Pick a verdict on the look' : needsWords(verdict, notes[0]) ? NEEDS_WORDS : busy ? WAITING : ends ? 'Sends the look; the decision goes with it' : 'Then the decision'}</span>
      </div>
    </>}>
      <LookContent item={look} />
    </Step>
  );
}

/**
 * Step 2: the decide's options and the lone decide's own-words box (T78, D-pairwords). Its words are the option's notes
 * when one is picked; with none, they're the decide's answer; its images (T396) go with it. The step's Send, the only
 * one (the box's own is hidden), sends the one paired batch with the look's held verdict.
 */
function DecideStep({ decide, notes, images, label, onBack, onSend, gone }: { decide: DecideItem; notes: Draft; images: Images; label: string; onBack: () => void; onSend: (option: string | null, words: string) => Promise<boolean>; gone?: ReactNode }) {
  const [option, setOption] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const can = pairCanSend(option, notes[0]) && !busy;
  return (
    <Step name={`Step ${label}: Decide ${decide.id}`} actions={gone ?? <>
      {decide.d.options?.length
        ? <LetterButtons label="The decision" options={decide.d.options} rec={decide.d.rec} picked={option} onPick={setOption} />
        : <Pick label="The decision" options={optionsOf(decide.d)} value={option} onPick={setOption} />}
      <Comment label="Or answer in your own words" draft={notes}><AnswerImages images={images} onBusy={setBusy} /></Comment>
      <div className="flex items-center gap-sm">
        <Button size="sm" variant="ghost" onClick={onBack}>Back</Button>
        <Button size="sm" disabled={!can} onClick={() => can && void onSend(option, notes[0])}>Send</Button>
        {!can && <span className={'type-caption ' + faint}>{busy ? WAITING : needsWords(option, notes[0]) ? NEEDS_WORDS : 'Pick an option or answer in your own words to send both'}</span>}
      </div>
    </>}>
      <DecideContent item={decide} picked={option} onPick={setOption} />
    </Step>
  );
}

/** The line over a run's commands (T841): run in order, in a terminal, on the machine its `where` names when it has one.
 *  Empty with no commands, and for a member's permission prompt, whose command the member runs, not the designer. */
function runLead(r: RunItem): string {
  if (!r.commands.length || r.auto === 'permission' || r.options?.length) return '';
  const where = typeof r.where === 'string' ? r.where.trim() : '';
  return `In a terminal${where && ' on ' + where}, run ${r.commands.length === 1 ? 'this' : 'these in order'}:`;
}

/** What the board runs in the project folder once a run is answered Done (T434), said before it is (T928): null without one. */
export function RunVerify({ r, className }: { r: RunItem; className: string }) {
  if (typeof r.verify !== 'string' || !r.verify.trim()) return null;
  return <p className={className} data-run-verify>Done also runs <code className="whitespace-pre-wrap font-mono [overflow-wrap:anywhere]">{r.verify}</code></p>;
}

/** A study's look (T1030): the study's own answers, the same as in its idea's chat (T872: never Good, which would close the
 *  look with no verdict). An option of the look's takes its words to Refine's box (T933). */
function StudyLook({ item, idea: id, project, gone, said }: { item: Extract<Item, { kind: 'look' }>; idea: string; project: string; gone?: ReactNode; said?: ReactNode }) {
  const { state, m, pickIdea } = useContext(ShapeContext)!;
  const [carried, setCarried] = useState<Carried>();
  const idea = state.ideas?.find(i => i.id === id), row = !gone && idea ? studyRows(state, idea).find(r => r.look === item.id) : undefined;
  const lead = idea?.prototype?.look === item.id, talks = state.questions?.some(q => q.id === id);
  return (
    <>
      <DialogBody><LookContent item={item} says={gone ? '' : 'An option goes in Refine’s box, to change or send.'} onPick={row ? o => setCarried({ words: o === NEEDS_WORK ? '' : o, of: item.l.options ?? [] }) : undefined} /></DialogBody>
      <div className="space-y-sm" data-dialog-actions>
        {said}
        {gone ?? <>
          {idea && row && <StudyAnswer idea={idea} row={row} project={project} proceeds={!talks} titled={false} carried={carried} onAnswered={() => m.setOpen(null)} />}
          <Button size="sm" variant="ghost" onClick={() => { m.setOpen(null); pickIdea(id, true); toPrototype(id, lead ? undefined : item.id); }} data-to-idea>Go to its idea</Button>
        </>}
      </div>
    </>
  );
}

/** An item's whole content in its dialog, with its answers. `answer` posts and reports success. Every answer (a button,
 *  an option, the box's Send) carries the images under the notes (T396), and waits while one is still uploading. */
/** With `gone` (T292: the item left the queue while open), its words stay and the note takes the answers' place. */
export function ItemBody({ item, answer, project, gone, failed }: {
  item: Item; answer: (text: string, images?: string[]) => Promise<boolean>; project: string; gone?: ReactNode
  /** pressed on its For you card and it didn't go (T804): what was pressed and why, said over the answers */ failed?: Failed
}) {
  // kept in the browser until sent, so a reload onto a new version doesn't lose it; an answer button sends it too
  const draft = useDraft(project, item.id);
  // the answer's images (T396), and whether one is still uploading (every answer waits for it)
  const images = useImages(project, item.id);
  const [busy, setBusy] = useState(false);
  // "Needs work" with an empty box sends nothing: it asks for the words, in the box (T113)
  const box = useRef<HTMLTextAreaElement>(null);
  const [asked, setAsked] = useState(false);
  const hint = asked && !draft[0].trim() ? NEEDS_WORDS : undefined;
  const pick = gone ? undefined : (o: string) => void press(o);
  const shape = useContext(ShapeContext);
  const didntGo = failed && (
    <p role="alert" data-answer-failed className="type-body-sm rounded-[var(--radius-md)] bg-[var(--color-surface-section)] px-xs py-2xs">
      {failedText(failed)}
    </p>
  );
  const actions = (node: ReactNode) => <div className="space-y-sm" data-dialog-actions>{didntGo}{gone ?? node}</div>;
  /** Sends `text` with the images; the words' draft and the images clear on success. */
  const send = async (text: string) => {
    if (busy) return false;
    const ok = await answer(text, images[0]);
    if (ok) images[2]();
    return ok;
  };
  const press = async (word: string) => {
    if (needsWords(word, draft[0])) { setAsked(true); box.current?.focus(); return; }
    if (await send(withNotes(word, draft[0]))) draft[2]();
  };
  const field = <AnswerImages images={images} onBusy={setBusy} />;
  const waiting = busy && <span className={'type-caption self-center ' + faint}>{WAITING}</span>;
  if (item.kind === 'decide') {
    const d = item.d;
    return (
      <>
        <DialogBody><DecideContent item={item} onPick={pick} /></DialogBody>
        {actions(<>
          {d.options?.length
            ? <>
                <LetterButtons label="The decision" options={d.options} rec={d.rec} onPick={o => void press(o)} />
                {busy && <p className={'type-caption ' + faint}>{WAITING}</p>}
              </>
            : <div className="flex flex-wrap gap-2xs">
                {optionsOf(d).map(o => <Button key={o} size="sm" variant={o === d.rec ? 'primary' : 'outline'} disabled={busy} onClick={() => void press(o)}>{o}</Button>)}
                {waiting}
              </div>}
          <Comment label="Or answer in your own words" onSend={send} draft={draft} hint={hint} box={box} busy={busy}>{field}</Comment>
        </>)}
      </>
    );
  }
  if (item.kind === 'look' && item.prototype && shape) return <StudyLook item={item} idea={item.prototype} project={project} gone={gone} said={didntGo} />;
  if (item.kind === 'look') {
    return (
      <>
        <DialogBody><LookContent item={item} onPick={item.l.options?.length && pick ? o => pick(lookAnswer(item.l, o)) : undefined} /></DialogBody>
        {actions(<>
          <div className="flex flex-wrap gap-2xs">
            {/* a look's own choices (T239) by their letters (T238): the rec's answers Good, another its own words */}
            {item.l.options?.length
              ? <LetterButtons label="The look" options={item.l.options} rec={item.l.rec} onPick={o => void press(lookAnswer(item.l, o))} />
              : <Button size="sm" variant="outline" disabled={busy} onClick={() => void press('Good')}>Good</Button>}
            <Button size="sm" variant="outline" disabled={!draft[0].trim() || busy} onClick={() => void press('Needs work')}>Needs work</Button>
            {!draft[0].trim() ? <span className={'type-caption self-center ' + faint}>{WRITE_FIRST}</span> : waiting}
          </div>
          <Comment label="Or say what you see" onSend={send} draft={draft} hint={hint} box={box} busy={busy}>{field}</Comment>
        </>)}
      </>
    );
  }
  const r = item.r;
  // a report on Ringmaster (T1083, core/board/feedback.mjs itemOf): its first button takes the designer's sentence, and any
  // other goes alone, whatever is typed: the board takes no note with it
  if (r.auto === 'feedback') return (
    <>
      <DialogBody>
        <Markdown text={r.what} />
        {shape && r.feedback && <Button size="sm" variant="outline" className="self-start" data-to-report onClick={() => { shape.m.setOpen(null); shape.toReport(r.feedback!); }}>Open the report</Button>}
      </DialogBody>
      {actions(<>
        <Comment label="What should change? In your words" draft={draft} hint={hint} box={box} busy={busy} />
        <div className="flex flex-wrap gap-2xs">
          {r.options?.map((o, i) => <Button key={o} size="sm" variant={i ? 'outline' : 'primary'} disabled={busy || (!i && !draft[0].trim())} onClick={() => void (i ? send(o) : press(o))}>{o}</Button>)}
          {waiting}
        </div>
      </>)}
    </>
  );
  const lead = runLead(r);
  return (
    <>
    <DialogBody>
      <Markdown text={r.what} />
      {r.note && <Markdown text={r.note} className={'type-body-sm ' + muted} />}
      {lead && <p className="type-body" data-run-lead>{lead}</p>}
      <ol className="space-y-2xs">
        {r.commands.map((c, i) => (
          <li key={i} className="flex items-start gap-2xs">
            {/* the step's number, in the command's own type and padding so it sits on its first line; never selected with it */}
            {lead && <span className={'type-code shrink-0 select-none py-2xs tabular-nums ' + muted} data-run-step>{i + 1}</span>}
            <code className="type-code min-w-0 flex-1 overflow-x-auto rounded-[var(--radius-md)] bg-[var(--color-surface-section)] px-xs py-2xs">
              {/* wraps only at spaces: every word stays whole */}
              {c.split(' ').map((w, j) => <Fragment key={j}>{j ? ' ' : ''}<span className="whitespace-nowrap">{w}</span></Fragment>)}
            </code>
            <Button size="icon" variant="ghost" Icon={Copy} iconOnly aria-label={'Copy command ' + (i + 1)} onClick={() => void navigator.clipboard?.writeText(c)} />
          </li>
        ))}
      </ol>
      <RunVerify r={r} className={'type-caption ' + muted} />
      <Media item={item} />
    </DialogBody>
    {actions(<>
      <div className="flex flex-wrap gap-2xs">
        {/* a permission prompt answers with its own words (Allow / Deny, HF6), else the run is Done */}
        {(r.options?.length ? r.options : ['Done']).map(o => <Button key={o} size="sm" variant="outline" disabled={busy} onClick={() => void press(o)}>{o}</Button>)}
        {r.commands.length > 1 && <Button size="sm" variant="ghost" Icon={Copy} onClick={() => void navigator.clipboard?.writeText(r.commands.join('\n'))}>Copy all</Button>}
        {waiting}
      </div>
      {/* a member's permission prompt is answered by its own hook, words only: no images there (T396) */}
      <Comment label={r.options?.length ? 'Notes, or deny in your own words: ' + (r.member ?? 'the member') + ' is told why' : 'Or say what happened'} onSend={send} draft={draft} hint={hint} box={box} busy={busy}>
        {r.auto !== 'permission' && field}
      </Comment>
    </>)}
    </>
  );
}

/** T292: in an open dialog whose item has gone, in the answers' place: why it went, and the item that replaced it, if
 *  one did, with a way to open it. */
export function GoneNote({ why, next, onOpen }: { why: string; next?: { id: string; title: string }; onOpen?: (id: string) => void }) {
  return (
    <div data-gone role="status" className="space-y-2xs rounded-[var(--radius-md)] bg-[var(--color-surface-section)] px-xs py-2xs">
      <p className="type-body-sm m-0">{why}</p>
      {next && <p className={'type-body-sm m-0 ' + muted}>Replaced by {next.id}: {next.title}</p>}
      {next && onOpen && <Button size="sm" variant="outline" onClick={() => onOpen(next.id)}>Open {next.id}</Button>}
    </div>
  );
}
