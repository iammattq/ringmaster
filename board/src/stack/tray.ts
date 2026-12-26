// The approvals tray (T1011): a press that needs the designer's key isn't asked for its touch at once. It waits here, as
// the very lines the board would have signed (core/board/press-touch.mjs `touch`: title, words, branch and commit), and one
// touch signs all of them. It holds at most TRAY_MAX lines, lives only in the open page (nothing on the laptop can add to
// it, and a reload empties it) and is a project's own, by its name (api.ts boardName). Just before the touch each question is read again: one that changed
// or left the list goes out of the tray alone, with why, and the rest go. What the key is asked to sign must be exactly
// the lines the tray shows, and they are read once more after the touch, before anything is sent.
import { useSyncExternalStore } from 'react';
import type { BoardState, Sign } from '../../../core/types';

export const TRAY_MAX = 5;
/** One line the key signs, as the board made it; `branch` and `head` on a merge. */
export type TrayLine = { id: string; title?: string; words: string; branch?: string; head?: string };
export type TrayAnswer = { id: string; text: string; images?: string[]; rev?: string };
/** One press: its answers as they are sent, and the lines they need signed. `key`: its answers' ids, so one pressed again
 *  takes its place. `from`: the project the board said it would sign them for; the bare address can come to mean another.
 *  `commands`: what a permission prompt asks to run, whole, by its id (its title cuts it short). */
export type TrayEntry = { key: string; from: string; answers: TrayAnswer[]; lines: TrayLine[]; commands?: Record<string, string[]> };
/** `stale`: why an entry can't go any more, by its key, as far as the page knows. `pointed`: the one a link asked for, a new
 *  object each time, until it was shown. */
export type TrayView = { entries: readonly TrayEntry[]; notes: readonly string[]; sending: boolean; stale: Readonly<Record<string, string>>; pointed?: { key: string } };
/** What `send` needs of the board. `act` sends the answers in one action: `sign` says why the lines about to be signed
 *  can't be, `touched` why what was signed can't go after all; "" when they may. */
export type TraySend = {
  fresh: () => Promise<BoardState | null>;
  act: (answers: TrayAnswer[], guard: TrayGuard) => Promise<{ ok: boolean; error?: string }>;
};
export type TrayGuard = { sign: (s: Sign) => string; touched: () => Promise<string> };

export const CHANGED = 'The question has changed since this page showed it: read it again, then answer';
const GONE = 'It already has an answer, or is off the list';
const LOST = 'The board couldn’t be reached. Nothing was sent';
const OTHER = 'The key was asked to sign something this tray doesn’t show. Nothing was sent';
const UNHEARD = 'The board didn’t answer, so these may or may not have gone. Send again: what went is taken out first';
/** What is said of the ones left when others went out too late for this touch; "" when none did. */
const rest = ({ out, left }: { out: number; left: readonly TrayEntry[] }) => (!out ? '' : left.length ? 'The rest wait: one touch signs the whole list, so send them again' : 'Nothing was sent');
const EMPTY: TrayView = { entries: [], notes: [], sending: false, stale: {} };

const ELSEWHERE = 'It was pressed in another project than the board has open now';
const projectOf = (s: Sign): string => { try { return String(JSON.parse(s.payload).project ?? ''); } catch { return ''; } };
const itemsOf = (s: Sign): TrayLine[] => { try { const v = JSON.parse(s.payload).items; return Array.isArray(v) ? v : []; } catch { return []; } };
export function entryOf(answers: readonly TrayAnswer[], s: Sign, runs: BoardState['queue']['run'] = []): TrayEntry {
  const asked = (runs ?? []).filter(r => r.auto === 'permission' && r.commands?.length && answers.some(a => a.id === r.id));
  return { key: answers.map(a => a.id).join(' '), from: projectOf(s), answers: [...answers], lines: itemsOf(s), ...(asked.length ? { commands: Object.fromEntries(asked.map(r => [r.id, r.commands ?? []])) } : {}) };
}
export const linesIn = (entries: readonly TrayEntry[]) => entries.flatMap(e => e.lines);
/** How many lines still can go: the tray's places in use, since one marked stale takes none. */
export const placesIn = ({ entries, stale }: Pick<TrayView, 'entries' | 'stale'>) => linesIn(entries.filter(e => !stale[e.key])).length;
/** A line named for a note: its words and its question's title. */
const named = (e: TrayEntry) => e.lines.map(l => `“${l.words}” on ${l.title ?? l.id}`).join(', ');
/** Why an entry can't go as it stands on the board now; "" when it can. */
export function staleWhy(e: TrayEntry, s: BoardState): string {
  const on = [...s.queue.decide, ...s.queue.look, ...(s.queue.run ?? [])];
  if (e.answers.some(a => a.id in s.answers || !on.some(it => it.id === a.id))) return GONE;
  return e.answers.some(a => a.rev !== s.cardRevs?.[a.id]) ? CHANGED : '';
}

export function createTray(max = TRAY_MAX) {
  let all: Readonly<Record<string, TrayView>> = {};
  const listeners = new Set<() => void>();
  const view = (at: string) => all[at] ?? EMPTY;
  const put = (at: string, v: Partial<TrayView>) => { all = { ...all, [at]: { ...view(at), ...v } }; listeners.forEach(l => l()); };
  /** Takes the entries that can't go any more (`stale`: why) out, each with its note; how many, and the ones left. */
  const sift = (at: string, of: readonly TrayEntry[], stale: (e: TrayEntry) => string) => {
    const out = of.flatMap(e => { const why = stale(e); return why ? [{ e, why }] : []; });
    if (out.length) put(at, { entries: view(at).entries.filter(e => !out.some(o => o.e === e)), notes: [...view(at).notes, ...out.map(o => `${named(o.e)} ${o.why === GONE ? 'is out of the tray' : 'wasn’t sent'}. ${o.why}.`)] });
    return { out: out.length, left: of.filter(e => !out.some(o => o.e === e)) };
  };
  return {
    view,
    /** Whether anything that can still go waits, in any project's tray: the page shows only the open one's. */
    waiting: () => Object.values(all).some(v => v.entries.some(e => !v.stale[e.key])),
    /** Marks the entries that can't go on the board as it is now; not while they are sent, when their own answers show on it. */
    mark(at: string, s: BoardState) {
      if (view(at).sending) return;
      const stale = Object.fromEntries(view(at).entries.flatMap(e => { const why = staleWhy(e, s); return why ? [[e.key, why]] : []; }));
      if (JSON.stringify(stale) !== JSON.stringify(view(at).stale)) put(at, { stale });
    },
    /** Shows the entry that holds this question, for a link to it; false when none does. */
    point(at: string, id: string): boolean {
      const e = view(at).entries.find(x => x.answers.some(a => a.id === id));
      if (e) put(at, { pointed: { key: e.key } });
      return !!e;
    },
    /** The one a link asked for has been shown: opening this tray again later doesn't go to it. */
    pointed(at: string) { put(at, { pointed: undefined }); },
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
    /** Puts a press in: "" or why not. The same question pressed again takes its first press's place, and
     *  what was known of that one goes with it. One that can't go any more takes none of the places. */
    add(at: string, e: TrayEntry): string {
      const ids = new Set(e.answers.map(a => a.id)), { entries, sending, stale: marks } = view(at);
      const others = entries.filter(x => !x.answers.some(a => ids.has(a.id)));
      const stale = Object.fromEntries(others.flatMap(x => (marks[x.key] ? [[x.key, marks[x.key]!]] : [])));
      const why = sending ? 'The tray is being sent. Press it again in a moment'
        : placesIn({ entries: [...others, e], stale }) > max ? `The tray holds ${max} approvals, so ${named(e)} didn’t go in. Send them or take one out first` : '';
      put(at, why ? { notes: [why + '.'] } : { entries: [...others, e], stale, notes: [] });
      return why;
    },
    take(at: string, key: string) { if (!view(at).sending) put(at, { entries: view(at).entries.filter(e => e.key !== key), notes: [] }); },
    hush(at: string) { put(at, { notes: [] }); },
    /** One touch for every line shown: the ids answered, [] when nothing went. What isn't sent stays, with why. */
    async send(at: string, { fresh, act }: TraySend): Promise<string[]> {
      if (view(at).sending || !view(at).entries.length) return [];
      put(at, { sending: true, notes: [] });
      const say = (why: string) => { if (why) put(at, { notes: [...view(at).notes, `${why.replace(/[.\s]+$/, '')}.`] }); return [] as string[]; };
      try {
        const s = await fresh();
        if (!s) return say(LOST);
        const { left } = sift(at, view(at).entries, e => staleWhy(e, s));
        if (!left.length) return [];
        // one marked stale took no place, and can go after all: its branch is back where it was, say
        if (linesIn(left).length > max) return say(`One touch signs at most ${max} approvals. Take ${linesIn(left).length - max} out first`);
        const listed = JSON.stringify(linesIn(left));
        const r = await act(left.flatMap(e => e.answers), {
          sign: x => {
            const other = rest(sift(at, left, e => (e.from === projectOf(x) ? '' : ELSEWHERE)));
            if (other) return other;
            const asked = itemsOf(x).map(l => JSON.stringify(l));
            return JSON.stringify(itemsOf(x)) === listed ? '' : rest(sift(at, left, e => (e.lines.every(l => asked.includes(JSON.stringify(l))) ? '' : CHANGED))) || OTHER;
          },
          touched: async () => { const now = await fresh(); return now ? rest(sift(at, left, e => staleWhy(e, now))) : LOST; },
        });
        // one changed after the last look: the board refused them all (press-touch.mjs `a.tray`), and only that one goes out
        if (!r.ok && r.error === CHANGED) { const now = await fresh(); return say((now && rest(sift(at, left, e => staleWhy(e, now)))) || r.error); }
        if (!r.ok) return say(r.error ?? UNHEARD);
        put(at, { entries: view(at).entries.filter(e => !left.includes(e)) });
        return left.flatMap(e => e.answers.map(a => a.id));
      } finally { put(at, { sending: false }); }
    },
  };
}
export type Tray = ReturnType<typeof createTray>;
/** The page's one tray. */
export const tray = createTray();
export const useTray = (at: string, of: Tray = tray): TrayView => useSyncExternalStore(of.subscribe, () => of.view(at), () => of.view(at));
