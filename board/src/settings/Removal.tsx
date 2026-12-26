// Removing an added computer (T989): the question on its page, what's left to do while studio can still get in or can't
// tell, and the page once that computer refused it. The board decides which (core/join/removal.mjs); this only says it.
import { Button, Checkbox, CommandBlock, Notice } from '@levain/ui-react';
import { CircleCheck, CircleDashed } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Computer, ComputersReply } from '../../../core/types';
import { tellComputer } from '../api';

const UNDO = 'sudo ringmaster-computer remove', WHOLE = 'sudo /etc/ringmaster/computer/ringmaster-computer remove';
const and = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '');
/** "Tally’s code", or "the code of Tally and Kiln". */
const codeOf = (projects: string[]) => (!projects.length ? 'its projects’ code' : projects.length === 1 ? `${projects[0]}’s code` : `the code of ${and(projects)}`);

/** The page's foot: Remove, which asks once more there. */
export function Remove({ computer: c, board, onRemove }: { computer: Computer; board: string; onRemove: () => Promise<void> }) {
  const [asked, setAsked] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [ends, setEnds] = useState<string[]>([]); // the browsers on it to end too
  const card = useRef<HTMLLIElement>(null), foot = useRef<HTMLDivElement>(null), here = useRef(true), was = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  // the pressed button is gone: focus goes to what took its place
  useEffect(() => {
    if (asked) { card.current?.focus({ preventScroll: true }); card.current?.scrollIntoView?.({ block: 'nearest' }); } else if (was.current) foot.current?.querySelector('button')?.focus();
    was.current = asked;
  }, [asked]);
  const keep = () => { setAsked(false); setError(''); setEnds([]); };
  const go = async () => {
    setBusy(true); setError('');
    const wrong = await tellComputer('remove', { id: c.id, browsers: ends });
    if (!wrong && c.browsers?.some(b => b.here && ends.includes(b.id))) return location.reload(); // this one: the board gives it the page a browser that isn't approved gets
    if (here.current) setError(wrong);
    await onRemove();
    if (here.current) setBusy(false);
  };
  if (!asked) return <div ref={foot} className="remove"><Button size="sm" variant="ghost" onClick={() => setAsked(true)}>Remove {c.name}</Button></div>;
  return <ul className="steps">
    <li ref={card} tabIndex={-1} role="group" aria-labelledby="remove-title" data-remove="" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); if (!busy) keep(); } }}>
      <h2 id="remove-title">Remove {c.name}?</h2>
      <p>{board} stops sending it work now. Any job there ends. You then run one line on {c.name} to delete {c.bare ? 'what joining set up' : codeOf(c.projects)}.</p>
      {c.browsers?.map(b => <Checkbox key={b.id} checked={ends.includes(b.id)} disabled={busy} onChange={v => setEnds(l => (v ? [...l, b.id] : l.filter(x => x !== b.id)))}
        label={<span className="name">Also stop its browser opening this board<small>{b.name}{b.here && '. That’s this one: it’ll need a new code to come back'}</small></span>} />)}
      {error && <Notice tone="error" className="self-stretch [overflow-wrap:anywhere]">{error}</Notice>}
      <div className="acts">
        <Button size="sm" variant="danger" disabled={busy} onClick={() => void go()}>{busy ? 'Removing…' : 'Remove'}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={keep}>Keep it</Button>
      </div>
    </li>
  </ul>;
}

const Row = ({ done, title, line }: { done?: boolean; title: string; line?: string }) => (
  <li data-active={done ? undefined : ''}>
    {done ? <CircleCheck role="img" aria-label="Done" size={18} /> : <CircleDashed role="img" aria-label="Not yet" size={18} />}
    <span className="name">{title}{line && <small>{line}</small>}</span>
  </li>
);
const Rows = ({ board, stopping, children }: { board: string; stopping?: string; children: ReactNode }) => (
  <div className="checks"><ul className="add-project-list kept" aria-label="What’s done">
    <Row done={!stopping} title={`${board} sends it no more work`} line={stopping} />
    <Row done title="Its approval is ended" line="Joining again needs a new code and your key" />
    {children}
  </ul></div>
);
const Undo = () => <>
  <div className="add-project-runs"><CommandBlock commands={[UNDO]} /></div>
  <p>If the terminal can’t find that command, run <code className="type-code [overflow-wrap:anywhere]">{WHOLE}</code></p>
</>;

/** Its page from Remove until it has refused studio's key. */
export function Removing({ computer: c, board, onBack }: { computer: Computer; board: string; onBack: () => void }) {
  const once = c.tried === 'refused', more = c.jobs.length - 1;
  const line = {
    'not yet': `${board} is trying now`, in: `It still can. ${board} tries again every minute`,
    off: `${board} can’t reach ${c.name}, so it can’t tell. Turn it on: ${board} tries again every minute`,
    key: `${board} can’t use its own key for jobs, ~/.ssh/ringmaster_jobs, so it can’t tell. The file may be missing, damaged, readable by others or locked with a passphrase. ${board} tries again every minute`,
    refused: `${c.name} refused it once. ${board} tries once more in a minute, to be sure`,
  }[c.tried ?? 'not yet'];
  return <>
    <h1 id="settings-title">{once ? `Making sure ${c.name} is removed` : `One step left on ${c.name}`}</h1>
    <p className="lead">{board} has let go of it.{!once && ` ${c.bare ? 'What joining set up' : `Its own copy of ${and(c.projects) || 'its projects'}`} is still there until you run the line below.`}</p>
    <div role="status"><Rows board={board} stopping={c.jobs.length ? `Stopping ${c.jobs[0]!.line}${more ? `, and ${more} more` : ''}` : undefined}>
      <Row title={`${board} can’t get in`} line={line} />
    </Rows></div>
    <ul className="steps">
      <li><h2>Run this on {c.name}</h2><Undo /></li>
      <li><h2>If it’s lost, sold or broken</h2>
        <p>Remove {c.name} on Tailscale’s Machines page. That cuts it off from your devices{c.bare ? '. No project’s code was sent there.' : `, but its copy of ${and(c.projects) || 'your projects'} stays on its disk. Change any password or key ${codeOf(c.projects)} holds.`}</p>
        {!!c.browsers?.length && <p>Its browser can still open this board. Remove {and(c.browsers.map(b => b.name))} under Phones, in Settings.</p>}
        <p>It stays listed as “Removing”, since {board} can’t make sure without an answer from it.</p></li>
    </ul>
    <div className="remove"><Button size="sm" variant="ghost" onClick={onBack}>Back to Computers</Button></div>
  </>;
}

type Gone = NonNullable<ComputersReply['removed']>[number];
/** What studio can't know about a computer that's gone, and the line to run there if it wasn't: from here, a server that is
 *  only stopped looks like a finished undo. */
const StillToCheck = ({ computer: c, board }: { computer: Gone; board: string }) => <>
  <p>{board} can’t see {c.name}’s disk. The terminal there says whether {c.bare ? 'what joining set up is' : 'your projects’ files are'} gone.</p>
  <p>{c.answers ? <>Its server for jobs still answers, though it refuses {board}.</> : 'Its server for jobs is off, but it may only be stopped.'} If you haven’t run this there yet, run it now:</p><Undo />
</>;
/** The same in the list, for whoever wasn't on its page when it went. */
export const RemovedNotes = ({ computers, board }: { computers: Gone[]; board: string }) => (
  <ul className="steps" aria-label="Removed computers">{computers.map(c => <li key={c.id} data-removed={c.id}><h3>{c.name} is removed</h3><StillToCheck computer={c} board={board} /></li>)}</ul>
);

/** Its page once it's gone from the list, for an hour. */
export function Removed({ computer: c, board, onBack }: { computer: Gone; board: string; onBack: () => void }) {
  const at = new Date(c.at), just = Date.now() - at.getTime() < 120_000;
  return <>
    <h1 id="settings-title">{c.name} is removed</h1>
    <p className="lead">{board} can’t get in.</p>
    <div role="status"><Rows board={board}><Row done title={`${board} can’t get in`} line={`Tried ${just ? 'just now' : `at ${at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}, with ${c.name} on`} /></Rows></div>
    <ul className="steps">
      <li><h2>Check {c.name}’s terminal</h2><StillToCheck computer={c} board={board} /></li>
    </ul>
    <div className="again"><Button size="sm" variant="primary" onClick={onBack}>Back to Computers</Button></div>
  </>;
}
