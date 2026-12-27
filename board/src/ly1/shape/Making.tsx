// What a discovery worker makes in a chat (T1042): over the reply box while it is being made, with Stop, and in the thread
// where it ended. A page it made has its study's own buttons there (StudyAnswers.tsx), on the newest round alone.
import { Button, RelativeTime } from '@levain/ui-react';
import { useState } from 'react';
import type { BoardQuestion, DiscoveryRun } from '../../../../core/types';
import { ThinkingMark } from '../ThinkingMark';

export const isLive = (r?: DiscoveryRun) => r?.state === 'waiting' || r?.state === 'running';
const COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];
const what = (r: DiscoveryRun) => (r.round > 1 ? `Round ${r.round}` : r.kind === 'research' ? 'Research' : 'Prototype');

/** Where a run stands, in words: "Prototype being made", "Round 2 stopped", "Research ready". */
export const standsAt = (r: DiscoveryRun) => `${what(r)} ${r.state === 'running' ? 'being made' : r.state === 'waiting' ? (r.full ? 'waiting' : 'starting') : r.state === 'done' ? 'ready' : 'stopped'}`;
/** What a worker's page is, for as long as it shows, and that it's done: nobody has checked research. */
export const kindLine = (r: DiscoveryRun) => (r.kind === 'research' ? 'Research' : 'Prototype') + (r.state === 'done' ? ' ready' : '') + (r.kind === 'research' ? ', not checked' : '') + (r.round > 1 ? ` · Round ${r.round}` : '');
export const newestOf = (q: BoardQuestion | undefined, name: string) => q?.work?.findLast(r => r.name === name);
/** The runs whose page's buttons go in the thread at them: the newest ended one of each page. */
export const newestEnded = (q: BoardQuestion | undefined, r: DiscoveryRun) => q?.work?.findLast(x => x.name === r.name && !isLive(x)) === r;

function Row({ r, stop }: { r: DiscoveryRun; stop: (id: string) => Promise<{ ok: boolean; error?: string }> }) {
  const [sending, setSending] = useState(false), [error, setError] = useState('');
  const press = async () => {
    setSending(true); setError('');
    const went = await stop(r.id);
    setSending(false);
    if (!went.ok) setError(went.error?.trim() || 'The board didn’t take it. Try again.');
  };
  return (
    <li className="chat-making" data-making={r.id} data-making-state={r.state}>
      {r.state === 'running' && <ThinkingMark />}
      <div className="type-body-sm min-w-0 flex-1">
        <p className="m-0"><strong>{standsAt(r)}</strong>{r.state === 'running' && r.startedAt && <span className="making-since">started <RelativeTime at={r.startedAt} /> ago</span>}</p>
        <p className="making-title">{r.title}</p>
        {r.state === 'waiting' && !!r.full && <p className="making-title" data-making-full>{COUNT[r.full] ?? r.full} {r.full === 1 ? 'is' : 'are'} being made already. This starts when one is done.</p>}
        {error && <p className="chat-refused m-0" role="alert">{error}</p>}
      </div>
      <Button size="sm" variant="outline" disabled={sending} aria-label={`Stop: ${r.title}`} onClick={() => void press()} data-making-stop>Stop</Button>
    </li>
  );
}

/** What is being made in chat `q`, in view wherever the chat is scrolled. */
export function Making({ q, stop }: { q?: BoardQuestion; stop: (id: string) => Promise<{ ok: boolean; error?: string }> }) {
  const live = (q?.work ?? []).filter(isLive);
  return live.length ? <ul className="chat-makings" aria-label="Being made">{live.map(r => <Row key={r.id} r={r} stop={stop} />)}</ul> : null;
}

/** A run that ended, as a line: one with no page to answer, or a round before the newest. */
export function Ended({ r }: { r: DiscoveryRun }) {
  return <div className="chat-event type-body-sm" data-message="event" data-made={r.id}><span className="making-ended"><strong>{standsAt(r)}</strong> {r.title}{r.why && <span className="making-why">{r.why}</span>}</span></div>;
}
