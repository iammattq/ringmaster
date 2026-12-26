// A new computer asks to join (T987): its code typed here, its projects picked, and the designer's key. In Settings, from
// its row there or from Add a computer, which turns into this once the computer asks. The board never shows the code.
import { Button, Checkbox, Notice, TextInput } from '@levain/ui-react';
import { ArrowLeft, ChevronRight, Server } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import type { AskEnd, Asking, AskingReply } from '../../../core/types';
import { approve, type Item, refuse } from './ask';
import './join.css';

const mins = (ms: number) => Math.min(10, Math.max(1, Math.round(ms / 60_000)));
const some = (n: number) => (n === 1 ? 'a minute' : `${n} minutes`);
const Rows = ({ label, children }: { label: string; children: ReactNode }) => <ul className="add-project-list kept short join-rows" aria-label={label}>{children}</ul>;
const Row = ({ title, line, end }: { title: string; line?: ReactNode; end?: ReactNode }) => <li><span className="name">{title}{line && <small>{line}</small>}</span>{end && <span className="end">{end}</span>}</li>;

/** Settings' rows for those that ask now. */
export const AskingRows = ({ asking, onOpen }: { asking: Asking[]; onOpen: (id: string) => void }) => !asking.length ? null : (
  <ul className="add-project-list" aria-label="Computers that ask to join">{asking.map(r => (
    <li key={r.id}><button type="button" data-asking={r.id} onClick={() => onOpen(r.id)}>
      <Server aria-hidden size={18} />
      <span className="name">{r.name} asks to join<small>Type its code to approve it</small></span>
      <ChevronRight aria-hidden size={16} />
    </button></li>
  ))}</ul>
);

const WHY: Record<Exclude<AskEnd, 'approved'>, (name: string) => string> = {
  refused: () => 'You said it isn’t yours. That computer can’t ask again for a day.',
  unsaved: () => 'You said it isn’t yours. The board couldn’t save that, so that computer can ask again.',
  tries: () => 'The code was wrong five times. If it’s your computer, paste the line there again for a new code.',
  timeout: () => 'It wasn’t approved within ten minutes. Paste the line there again for a new code.',
  again: name => `${name} asked again, so this request and its code are over.`,
  left: name => `${name} stopped waiting. Paste the line there again for a new code.`,
  board: name => `The board restarted, or the request is too old for it to remember. Settings shows what ${name} is approved for. To ask again, paste the line there for a new code.`,
};
type Who = { name: string; address: string };
/** `had`: what an earlier request got it, which this one's end doesn't change. */
function Gone({ who, why, had, error, next, onOpen, onBack }: { who: Who; why: Exclude<AskEnd, 'approved'>; had: string[]; error: string; next?: Asking; onOpen: (id: string) => void; onBack: () => void }) {
  return <>
    <h1 id="settings-title">The request is gone</h1>
    <p className="lead">{why === 'board' ? '' : had.length ? `This request wasn’t approved, but ${who.name} is still approved for ${had.join(', ')}. ` : 'It wasn’t approved, so it got no access and none of your code. '}{WHY[why](who.name)}</p>
    {error && <Notice tone="error" className="[overflow-wrap:anywhere]">{error}</Notice>}
    <div className="join-card"><h2>If you didn’t paste the line anywhere</h2>
      <p>Something on your Tailscale network asked. Tailscale calls it {who.name}, {who.address}. If you don’t know that device, remove it on Tailscale’s Machines page.</p></div>
    <div className="join-foot">{next ? <><Button variant="primary" onClick={() => onOpen(next.id)}>See the new request</Button><Button variant="ghost" onClick={onBack}>Back to Settings</Button></>
      : <Button variant="primary" onClick={onBack}>Back to Settings</Button>}</div>
  </>;
}
const Approved = ({ who, linux, projects, onBack }: { who: Who; linux: boolean; projects: string[]; onBack: () => void }) => <>
  <h1 id="settings-title">{who.name} is approved</h1>
  <p className="lead">{linux ? 'It gets no jobs until it has been tried out.' : 'It gets no jobs yet.'}</p>
  {!!projects.length && <Rows label="What was approved"><Row title="Approved for" line={projects.join(', ')} /></Rows>}
  <div className="join-card">{linux ? <><h2>It’s being tried out now</h2>
    <p>Ringmaster checks {who.name} and runs a small job of each kind there, with none of your code. That takes a few minutes at most. Its page in Settings then shows what it can do, and how many jobs it runs at once.</p></>
    : <><h2>Only Linux gets jobs for now</h2><p>{who.name} stays approved, but Ringmaster only sends jobs to an added computer with Linux.</p></>}</div>
  <div className="join-foot"><Button variant="primary" onClick={onBack}>Back to Settings</Button></div>
</>;
const Signing = ({ item }: { item: Item }) => <>
  <h1 id="settings-title">Touch your key</h1>
  <p className="lead" role="status">Your touch approves exactly this.</p>
  <Rows label="What your key signs">
    <Row title={item.name} line={`${item.address} on Tailscale`} />
    <Row title="The code you typed" end={<span className="type-code">{item.code.replace(/^(.{3})-?/, '$1-')}</span>} />
    <Row title="Runs jobs for" line={item.projects.map(p => p.name).join(', ')} />
    <Row title="Its SSH key" line={<span className="type-code">{item.key}</span>} />
  </Rows>
</>;

/** One request, until it's over. `project`: the board's, where the designer started from. */
export function Join({ id, data, lost, onOver, project, onOpen, onBack, onChange }: { id: string; data: AskingReply | null; lost: boolean; onOver: (id: string) => void; project?: string; onOpen: (id: string) => void; onBack: () => void; onChange: () => void }) {
  const now = data?.asking.find(r => r.id === id), over = data?.ended.find(r => r.id === id);
  const last = useRef(now); // what it was, for when it's over
  if (now) last.current = now;
  const told = useRef(over); // how it ended, kept: the board forgets it after ten minutes
  if (over) told.current = over;
  const [code, setCode] = useState(''), [picked, setPicked] = useState<string[] | null>(null);
  const [wrong, setWrong] = useState<number | null>(null), [error, setError] = useState('');
  const [busy, setBusy] = useState(false), [item, setItem] = useState<Item | null>(null);
  const [end, setEnd] = useState<AskEnd | null>(null), [given, setGiven] = useState<string[]>([]);
  const here = useRef(true), field = useRef<HTMLInputElement>(null);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  // over by the board's word too: another phone's answer, or the ten minutes. Not while this one's own answer is on its way
  const why = end ?? (busy || !data || now ? null : told.current?.reason ?? (lost ? null : 'board'));
  const r = last.current, all = data?.projects ?? [];
  const on = (picked ?? [...(r && !r.changed ? r.had : []), project ?? '']).filter((p, i, l) => all.includes(p) && l.indexOf(p) === i);
  const who = r ?? over ?? { name: 'The computer', address: 'an address the board no longer has' };
  // each of these takes the last one's place, and its pressed button with it: Escape and a screen reader stay in Settings
  useEffect(() => { const s = document.getElementById('settings-title')?.closest<HTMLElement>('[role="dialog"]'); s?.scrollTo?.(0, 0); s?.focus({ preventScroll: true }); }, [why, item]);
  useEffect(() => { if (wrong !== null) field.current?.focus(); }, [wrong]);
  if (why === 'approved') return <Approved who={who} linux={!r || r.system === 'Linux'} projects={given.length ? given : told.current?.had ?? []} onBack={onBack} />;
  if (why) return <Gone who={who} why={why} had={(told.current ?? r)?.had ?? []} error={why === 'unsaved' ? error : ''} next={data?.asking.find(x => x.id !== id && x.address === who.address)} onOpen={onOpen} onBack={onBack} />;
  if (item) return <Signing item={item} />;
  if (!r) return <p className="add-project-note" role="status">Looking for the request…</p>;

  const letters = code.replace(/[^a-z0-9]/gi, ''), ready = letters.length === 6 && !!on.length && !busy;
  const close = (reason: AskEnd) => { setEnd(reason); onOver(id); };
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true); setError(''); setWrong(null);
    const went = await approve(id, code, on, setItem, () => here.current);
    if (!here.current) return;
    setItem(null); setBusy(false);
    if ('ok' in went) { setGiven(on); close('approved'); onChange(); }
    else if ('gone' in went) close(went.gone);
    else if ('left' in went) setWrong(went.left);
    else setError(went.error);
  };
  const notMine = async () => {
    setBusy(true); setError('');
    const went = await refuse(id);
    if (!here.current) return;
    setBusy(false);
    if (went.error) setError(went.error);
    if (went.gone) close(went.gone);
  };
  const local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
  return <>
    <div className="back"><Button size="sm" variant="ghost" Icon={ArrowLeft} disabled={busy} onClick={onBack}>Settings</Button></div>
    <h1 id="settings-title">{r.name} asks to join</h1>
    <p className="lead">Only go on if you just pasted the line there.</p>
    <form className="join" onSubmit={e => void send(e)}>
      <Rows label="Who asks">
        <Row title={r.name} line={[r.system, r.account && `on Tailscale as ${r.account}`].filter(Boolean).join(', ')} end={<small>From Tailscale</small>} />
        <Row title={Date.now() - r.at < 45_000 ? 'Asked just now' : `Asked ${some(mins(Date.now() - r.at))} ago`} line={`The request ends in ${some(mins(r.ends - Date.now()))}`} />
      </Rows>
      {r.changed && <Notice tone="caution">{r.name} was approved before, with another SSH key. That’s expected if you removed Ringmaster there or set the computer up anew. If you didn’t, press Not mine.</Notice>}
      <div className="join-card"><TextInput ref={field} label={`Code shown on ${r.name}`} value={code} onChange={e => { setCode(e.target.value.toUpperCase()); setWrong(null); }} disabled={busy} maxLength={12}
        autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="done" inputClassName="join-code"
        error={wrong === null ? undefined : `That isn’t the code on ${r.name}. ${wrong} ${wrong === 1 ? 'try' : 'tries'} left.`} /></div>
      <h2 id="join-projects">Projects it may run jobs for</h2>
      <ul className="add-project-list kept short join-pick" aria-labelledby="join-projects">{all.map(p => (
        <li key={p}><Checkbox checked={on.includes(p)} disabled={busy} onChange={v => setPicked(v ? [...on, p] : on.filter(x => x !== p))} label={p} /></li>
      ))}</ul>
      <p className="join-note">{on.length ? `${r.name} gets these projects’ code and no others. To add one later, paste the line there again.` : 'Pick at least one project.'}</p>
      {error && <Notice tone="error" className="[overflow-wrap:anywhere]">{error}</Notice>}
      {lost && !error && <Notice tone="error">The board server isn’t answering.</Notice>}
      <div className="join-foot">
        <Button type="submit" variant="primary" disabled={!ready}>Approve with your key</Button>
        <Button variant="ghost" disabled={busy} onClick={() => void notMine()}>Not mine</Button>
      </div>
      <p className="join-note">Your phone or a USB key. Either one approves a new computer.{local && ' With only a phone, approve on the phone at the board’s Tailscale address: its passkey won’t sign at localhost.'}</p>
    </form>
  </>;
}
