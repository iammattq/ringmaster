// Settings' Computers (T991), beside Phones: what has to be right before a computer can be added, until all of it is; the
// computers that run this one's jobs, each with a page of its own; and the steps to add one. Joining itself is T987.
import { Button, CommandBlock, Notice, SegmentedControl, Tag } from '@levain/ui-react';
import { ArrowLeft, ChevronRight, CircleCheck, CircleMinus, Monitor, Server } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Computer, ComputerCheck, ComputersReply, JoinLineReply } from '../../../core/types';
import { askComputers, askJoinLine } from '../api';

/** The computers as the board last gave them, asked for again every 30 s while Settings is open. */
export function useComputers() {
  const [data, setData] = useState<ComputersReply | null>(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const here = useRef(true), asking = useRef<Promise<void> | null>(null);
  const load = () => (asking.current ??= askComputers().then(r => {
    asking.current = null;
    if (!here.current) return;
    if (r.ok) setData(r);
    setError(r.ok ? '' : r.error);
  }));
  // an answer already on its way may be from before what was just put right
  const again = async () => { setChecking(true); await asking.current; await load(); if (here.current) setChecking(false); };
  useEffect(() => {
    here.current = true;
    void load();
    const t = setInterval(() => { if (!document.hidden) void load(); }, 30_000);
    return () => { here.current = false; clearInterval(t); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, checking, again };
}
type Shown = ReturnType<typeof useComputers>;

const STATE: Record<Computer['state'], { word: string; about: string; variant?: 'success' | 'info' }> = {
  ready: { word: 'Ready', variant: 'success', about: 'It answers, and nothing is running on it.' },
  busy: { word: 'Busy', variant: 'info', about: 'It’s running a job now.' },
  off: { word: 'Off', about: 'Its network says it isn’t there: it’s off or asleep.' },
  unreachable: { word: 'Can’t be reached', about: 'It doesn’t answer. It may be off, or on another network.' },
  unknown: { word: 'Not known', about: 'It’s reached through another computer, so only a job can tell whether it answers.' },
};
/** As In market's kinds are shown. */
const State = ({ of }: { of: Computer['state'] }) => <span className="state"><Tag size="sm" variant={STATE[of].variant ?? 'muted'} className="shrink-0 px-xs py-3xs">{STATE[of].word}</Tag></span>;
const Kind = ({ id }: { id: string }) => (id === 'mac' ? <Monitor aria-hidden size={18} /> : <Server aria-hidden size={18} />);

const RIGHT: Record<ComputerCheck['id'], string> = { tailscale: 'Tailscale is on', phone: 'A phone is approved', passkey: 'A passkey is saved' };
/** The one thing to do about a check that isn't met. */
function Fix({ id, fix, computer, host }: { id: ComputerCheck['id']; fix?: ComputerCheck['fix']; computer: string; host: string }) {
  if (id === 'passkey') return <p>{host ? <>On your phone, open <code className="type-code">https://{host}/keys</code> and add a key. That page then shows a command to run on {computer}.</> : 'Put Tailscale right first: the passkey is made for its address.'}</p>;
  return <>
    <p>{fix ? `Run this on ${computer}. ${fix.say}` : id === 'phone' ? `Run this on ${computer}, then scan the code it shows with your phone:` : `Run this on ${computer}. It puts this right, or says what you have to do:`}</p>
    <CommandBlock commands={[fix?.run ?? 'ringmaster phone']} />
  </>;
}

/** The section in Settings. */
export function Computers({ data, error, checking, again, onOpen, onAdd }: Shown & { onOpen: (id: string) => void; onAdd: () => void }) {
  const ready = !!data && data.checks.every(c => c.ok);
  return (
    <section aria-labelledby="settings-computers">
      <h2 id="settings-computers">Computers</h2>
      <p className="lead">{data ? `${data.computer} runs Ringmaster. Other computers run its jobs.` : 'Other computers run this one’s jobs.'}</p>
      {!data && !error && <p className="add-project-note" role="status">Looking for computers…</p>}
      {error && <Notice tone="error" className="[overflow-wrap:anywhere]" action={<Button size="xs" variant="ghost" disabled={checking} onClick={() => void again()}>Try again</Button>}>{error}</Notice>}
      {data && !ready && <div className="checks">
        <h3 id="settings-checks">Before you add a computer</h3>
        <ul className="add-project-list kept" aria-labelledby="settings-checks">{data.checks.map(c => (
          <li key={c.id} data-check={c.id} data-ok={c.ok}>
            {c.ok ? <CircleCheck role="img" aria-label="Done" size={18} /> : <CircleMinus role="img" aria-label="To do" size={18} />}
            <div className="name">{c.ok ? RIGHT[c.id] : c.why}{!c.ok && <div className="fix"><Fix id={c.id} fix={c.fix} computer={data.computer} host={data.host} /></div>}</div>
          </li>
        ))}</ul>
        <Button size="sm" variant="outline" disabled={checking} onClick={() => void again()}>{checking ? 'Checking…' : 'Check again'}</Button>
      </div>}
      {data && (data.computers.length ? <ul className="add-project-list" aria-label="Computers that run jobs">{data.computers.map(c => (
        <li key={c.id}><button type="button" data-computer={c.id} onClick={() => onOpen(c.id)}>
          <Kind id={c.id} />
          <span className="name">{c.name}
            <small>{c.jobs.length ? c.jobs[0]!.line + (c.jobs.length > 1 ? `, and ${c.jobs.length - 1} more` : '') : 'Nothing running'}</small>
            <small>{[c.old && 'Set up the old way', c.projects.join(', ') || 'No projects'].filter(Boolean).join(' · ')}</small></span>
          <State of={c.state} />
          <ChevronRight aria-hidden size={16} />
        </button></li>
      ))}</ul> : <p className="add-project-note" role="status">No other computer runs jobs yet.</p>)}
      {data && <div className="add"><Button variant="primary" disabled={!ready} onClick={onAdd}>Add a computer</Button>
        {!ready && <p className="lead">You can add one once the three things above are right.</p>}</div>}
    </section>
  );
}

const Back = ({ onBack }: { onBack: () => void }) => <div className="back"><Button size="sm" variant="ghost" Icon={ArrowLeft} onClick={onBack}>Settings</Button></div>;

/** One computer's page. */
export function ComputerPage({ computer: c, onBack }: { computer: Computer; onBack: () => void }) {
  return <>
    <Back onBack={onBack} />
    <div className="top"><h1 id="settings-title">{c.name}</h1><State of={c.state} /></div>
    <p className="lead">{STATE[c.state].about}{c.old && ' It was set up the old way, by hand, and keeps working as it is.'}</p>
    <section aria-labelledby="computer-jobs">
      <h2 id="computer-jobs">Running now</h2>
      {c.jobs.length ? <ul className="add-project-list kept short" aria-labelledby="computer-jobs">{c.jobs.map((j, i) => <li key={i}><span className="name">{j.line}{j.project && <small>{j.project}</small>}</span></li>)}</ul>
        : <p className="add-project-note">Nothing is running.</p>}
    </section>
    <section aria-labelledby="computer-projects">
      <h2 id="computer-projects">Projects</h2>
      {c.projects.length ? <ul className="add-project-list kept short" aria-labelledby="computer-projects">{c.projects.map(p => <li key={p}><span className="name">{p}</span></li>)}</ul>
        : <p className="add-project-note">{c.id === 'mac' ? 'No project uses it yet. It builds iOS apps, for projects whose settings have one.' : 'No project uses it yet.'}</p>}
    </section>
  </>;
}

const Step = ({ n, title, children }: { n: number; title: string; children: ReactNode }) => <li><h2>{n}. {title}</h2>{children}</li>;

type System = 'linux' | 'mac';
/** The steps to add a computer, with the line `ringmaster join-line` prints for it (T986). */
export function AddComputer({ computer, onBack }: { computer: string; onBack: () => void }) {
  const [system, setSystem] = useState<System>('linux');
  const [lines, setLines] = useState<Partial<Record<System, JoinLineReply>>>({});
  const here = useRef(true);
  const load = async (s: System) => {
    setLines(l => ({ ...l, [s]: undefined }));
    const r = await askJoinLine(s);
    if (here.current) setLines(l => ({ ...l, [s]: r }));
  };
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  useEffect(() => { if (!lines[system]?.ok) void load(system); }, [system]); // eslint-disable-line react-hooks/exhaustive-deps
  const got = lines[system];
  return <>
    <Back onBack={onBack} />
    <h1 id="settings-title">Add a computer</h1>
    <p className="lead">Do the first two steps on the new computer, and the last one on your phone.</p>
    <ol className="steps">
      <Step n={1} title="Put it on Tailscale"><p>Install Tailscale from <code className="type-code">tailscale.com/download</code> and sign in with the account {computer} uses.</p></Step>
      <Step n={2} title="Paste this line in a terminal there">
        <SegmentedControl id="join-system" aria-label="The new computer’s system" size="sm" value={system} onChange={v => setSystem(v as System)} options={[{ label: 'Linux', value: 'linux' }, { label: 'Mac', value: 'mac' }]} />
        {!got ? <p role="status">Making the line. It looks up its script online, so this can take a minute…</p>
          : got.ok ? <>
            <div className="add-project-runs"><CommandBlock commands={[got.line]} /></div>
            <p>There’s no password or secret in it, so you can send it to yourself. It says what it will change and asks before it starts.</p>
            <p>If the terminal says FAILED, nothing ran: copy the line again. If it fails twice, don’t add this computer yet.</p>
          </> : <Notice tone="error" className="self-stretch [overflow-wrap:anywhere]" action={<Button size="xs" variant="ghost" onClick={() => void load(system)}>Try again</Button>}>There’s no line to paste: {got.error}.{got.fix && ` To put it right: ${got.fix}`}</Notice>}
      </Step>
      <Step n={3} title="Type its code and approve it on your phone"><p>The new computer shows a code. You type it in Settings on your phone, and approve it with your passkey.</p></Step>
    </ol>
    <Notice tone="caution">You don’t need to open a port, change your router or turn on Tailscale Funnel. If anything asks you to, stop: it isn’t part of this.</Notice>
    <Notice tone="info" data-waiting="">Waiting for the computer. The code and the approval come next: this version of Ringmaster doesn’t have them yet. Until then the new computer runs no jobs, and nobody can log in to it this way.</Notice>
  </>;
}
