// Settings' Computers (T991), beside Phones: what has to be right before a computer can be added, until all of it is; the
// computers that run this one's jobs, each with a page of its own, where an added one is removed (T989, Removal.tsx); and the
// steps to add one (T1056: Ringmaster's installer first), which give way to its request once it asks (T987, ../join/).
import { Button, Checkbox, CommandBlock, Notice, SegmentedControl, Tag } from '@levain/ui-react';
import { ArrowLeft, ChevronRight, CircleCheck, CircleMinus, Minus, Monitor, Plus, Server } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Asking, Computer, ComputerCheck, ComputersReply, JobPlace, JoinLineReply } from '../../../core/types';
import { askComputers, askJoinLine, tellComputer } from '../api';
import { AskingRows } from '../join/Join';
import { Remove, RemovedNotes, Removing } from './Removal';

/** The computers as the board last gave them, asked for again every 30 s while Settings is open, every 10 s while one is being removed and every 3 s while one is tried out. */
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
    return () => { here.current = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const some = (s: Computer['state']) => !!data?.computers.some(c => c.state === s), every = some('trying') ? 3_000 : some('removing') ? 10_000 : 30_000;
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) void load(); }, every);
    return () => clearInterval(t);
  }, [every]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, checking, again };
}
type Shown = ReturnType<typeof useComputers>;

const STATE: Record<Computer['state'], { word: string; about: string; variant?: 'success' | 'info' }> = {
  ready: { word: 'Ready', variant: 'success', about: 'It answers, and nothing is running on it.' },
  busy: { word: 'Busy', variant: 'info', about: 'It’s running a job now.' },
  off: { word: 'Off', about: 'Its network says it isn’t there: it’s off or asleep.' },
  unreachable: { word: 'Can’t be reached', about: 'It doesn’t answer. It may be off, or on another network.' },
  unknown: { word: 'Not known', about: 'It’s reached through another computer, so only a job can tell whether it answers.' },
  trying: { word: 'Trying it out', variant: 'info', about: 'Ringmaster checks it and runs a small job of each kind there. That takes a few minutes at most.' },
  failed: { word: 'Check failed', about: 'It gets no jobs until a check passes.' },
  unchecked: { word: 'Not checked', about: 'You approved it, but it hasn’t been tried out yet. It gets no jobs before that.' },
  unused: { word: 'No jobs', about: 'You approved it, but it gets no jobs: for now, Ringmaster only sends them to an added computer with Linux.' },
  unapproved: { word: 'Not approved', about: 'Its approval doesn’t match a key saved here now, so it gets no jobs. Paste the line there again to approve it.' },
  removing: { word: 'Removing', about: 'It gets no more jobs. There’s one step left on it.' },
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
export function Computers({ data, error, checking, again, asking, onOpen, onAsk, onAdd }: Shown & { asking: Asking[]; onOpen: (id: string) => void; onAsk: (id: string) => void; onAdd: () => void }) {
  const ready = !!data && data.checks.every(c => c.ok);
  return (
    <section aria-labelledby="settings-computers">
      <h2 id="settings-computers">Computers</h2>
      <p className="lead">{data ? `${data.computer} runs Ringmaster. Other computers run its jobs.` : 'Other computers run this one’s jobs.'}</p>
      {!data && !error && <p className="add-project-note" role="status">Looking for computers…</p>}
      {error && <Notice tone="error" className="[overflow-wrap:anywhere]" action={<Button size="xs" variant="ghost" disabled={checking} onClick={() => void again()}>Try again</Button>}>{error}</Notice>}
      <AskingRows asking={asking} onOpen={onAsk} />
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
            <small>{c.jobs.length ? c.jobs[0]!.line + (c.jobs.length > 1 ? `, and ${c.jobs.length - 1} more` : '') : c.state === 'removing' ? 'Not finished: open it to see what’s left' : 'Nothing running'}</small>
            <small>{[c.old && 'Set up the old way', c.projects.join(', ') || 'No projects'].filter(Boolean).join(' · ')}</small></span>
          <State of={c.state} />
          <ChevronRight aria-hidden size={16} />
        </button></li>
      ))}</ul> : <p className="add-project-note" role="status">No other computer runs jobs yet.</p>)}
      {!!data?.removed?.length && <RemovedNotes computers={data.removed} board={data.computer} />}
      {data && <div className="add"><Button variant="primary" disabled={!ready} onClick={onAdd}>Add a computer</Button>
        {!ready && <p className="lead">You can add one once the three things above are right.</p>}</div>}
    </section>
  );
}

export const Back = ({ onBack }: { onBack: () => void }) => <div className="back"><Button size="sm" variant="ghost" Icon={ArrowLeft} onClick={onBack}>Settings</Button></div>;

const PLACES: { id: JobPlace; name: string; fine: string }[] = [
  { id: 'suite', name: 'Tests', fine: 'A small test passed there' },
  { id: 'build', name: 'Builds', fine: 'A small build’s file came back' },
  { id: 'capture', name: 'Captures', fine: 'Chrome draws with the graphics card' },
];
/** The most of one kind at once, as the board's server has it (core/join/jobs.mjs). */
const MOST = 8;
/** What an added computer's trial found, and how many jobs of each kind it runs at once (T988). Each press is saved. */
function Jobs({ computer: c, trial, kinds: saved, most, onChange }: { computer: Computer; trial: NonNullable<Computer['trial']>; kinds: Record<JobPlace, number>; most: number; onChange: () => Promise<void> }) {
  const [mine, setMine] = useState<Record<JobPlace, number> | null>(null), [error, setError] = useState('');
  const count = useRef(0), sent = useRef(Promise.resolve());
  const kinds = mine ?? saved, all = PLACES.reduce((n, p) => n + (trial.kinds[p.id].ok ? kinds[p.id] : 0), 0);
  // one after another, and the board's own numbers again only after the last
  const set = (id: JobPlace, n: number) => {
    const next = { ...kinds, [id]: n }, me = ++count.current;
    setMine(next); setError('');
    sent.current = sent.current.then(async () => {
      const wrong = await tellComputer('settings', { id: c.id, kinds: next });
      if (me !== count.current) return;
      setError(wrong);
      await onChange();
      if (me === count.current) setMine(null);
    });
  };
  return (
    <section aria-labelledby="computer-kinds">
      <h2 id="computer-kinds">Kinds of job, and how many at once</h2>
      <p className="lead">{trial.threads} threads · {trial.memory} GB memory. Benchmarks stay on the PC, and iOS apps on a Mac. The trial runs small jobs of its own. Whether a project’s dependencies install here shows at its first job.</p>
      <ul className="add-project-list kept short job-kinds" aria-labelledby="computer-kinds">{PLACES.map(({ id, name, fine }) => {
        const { ok, why } = trial.kinds[id], n = ok ? kinds[id] : 0;
        return <li key={id} data-kind={id}>
          <Checkbox checked={n > 0} disabled={!ok || (!n && all >= most)} onChange={v => set(id, v ? 1 : 0)} label={<span className="name">{name}<small>{ok ? fine : why}</small></span>} />
          {n > 0 && <span className="count" role="group" aria-label={`${name} at once`}>
            <Button size="icon" variant="ghost" Icon={Minus} iconOnly aria-label="One fewer" disabled={n <= 1} onClick={() => set(id, n - 1)} />
            <output>{n}</output>
            <Button size="icon" variant="ghost" Icon={Plus} iconOnly aria-label="One more" disabled={n >= MOST || all >= most} onClick={() => set(id, n + 1)} />
          </span>}
        </li>;
      })}</ul>
      {all >= most && <p className="add-project-note">That’s the most it runs at once, all kinds together: {most}.</p>}
      {error && <Notice tone="error" className="[overflow-wrap:anywhere]">{error}</Notice>}
    </section>
  );
}
/** Tries an added computer out again: shown only while something is wrong with it. */
function CheckAgain({ computer: c, onChange }: { computer: Computer; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const bad = PLACES.filter(p => c.trial && !c.trial.kinds[p.id].ok).length;
  if (!['failed', 'unchecked'].includes(c.state) && (!bad || !['ready', 'busy'].includes(c.state))) return null;
  const go = async () => { setBusy(true); setError(await tellComputer('check', { id: c.id })); await onChange(); setBusy(false); };
  return <>
    {c.why && <Notice tone="error" className="[overflow-wrap:anywhere]">What’s wrong: {c.why}.</Notice>}
    {error && <Notice tone="error" className="[overflow-wrap:anywhere]">{error}</Notice>}
    <div className="again"><Button size="sm" variant="outline" disabled={busy} onClick={() => void go()}>{c.state === 'unchecked' ? 'Try it out' : 'Check again'}</Button></div>
  </>;
}

/** One computer's page. `board`: the name of the board's own; `onRemove`: once Remove was pressed there. */
export function ComputerPage({ computer: c, board, onBack, onChange, onRemove }: { computer: Computer; board: string; onBack: () => void; onChange: () => Promise<void>; onRemove: () => Promise<void> }) {
  if (c.state === 'removing') return <><Back onBack={onBack} /><Removing computer={c} board={board} onBack={onBack} /></>;
  return <>
    <Back onBack={onBack} />
    <div className="top"><h1 id="settings-title">{c.name}</h1><State of={c.state} /></div>
    <p className="lead">{STATE[c.state].about}{c.old && ' It was set up the old way, by hand, and keeps working as it is.'}</p>
    <CheckAgain computer={c} onChange={onChange} />
    {c.trial && c.kinds && c.most && <Jobs computer={c} trial={c.trial} kinds={c.kinds} most={c.most} onChange={onChange} />}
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
    {!c.old && <Remove computer={c} board={board} onRemove={onRemove} />}
  </>;
}

const Step = ({ n, title, children }: { n: number; title: string; children: ReactNode }) => <li><h2>{n}. {title}</h2>{children}</li>;

type System = 'linux' | 'mac';
/** Ringmaster's own installer, told to add the computer it runs on (T1056). From the public repo, where the line made for
 *  this board downloads its script too. */
const INSTALL = 'curl -fsSL https://raw.githubusercontent.com/iammattq/ringmaster/main/install.sh | bash -s -- --add';

/** The steps to add a computer. On Linux the installer does the first ones and finds this Ringmaster by `host`, its Tailscale
 *  name; the line `ringmaster join-line` prints for this board (T986) comes second there, and is the only way on a Mac. */
export function AddComputer({ computer, host, asking, onAsk, onBack }: { computer: string; host: string; asking: Asking[]; onAsk: (id: string) => void; onBack: () => void }) {
  const [system, setSystem] = useState<System>('linux');
  const [made, setMade] = useState(false); // the line made for this board, on Linux
  const [lines, setLines] = useState<Partial<Record<System, JoinLineReply>>>({});
  const here = useRef(true), byLine = made || system === 'mac';
  const load = async (s: System) => {
    setLines(l => ({ ...l, [s]: undefined }));
    const r = await askJoinLine(s);
    if (here.current) setLines(l => ({ ...l, [s]: r }));
  };
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  useEffect(() => { if (byLine && !lines[system]?.ok) void load(system); }, [system, byLine]); // eslint-disable-line react-hooks/exhaustive-deps
  const got = lines[system];
  const code = <Step n={3} title="Type its code and approve it on your phone"><p>The new computer shows a code. Open Settings on your phone, type the code there and approve it with your passkey.</p></Step>;
  return <>
    <Back onBack={onBack} />
    <h1 id="settings-title">Add a computer</h1>
    <p className="lead">Do the first two steps on the new computer, and the last one on your phone.</p>
    <SegmentedControl id="join-system" aria-label="The new computer’s system" size="sm" value={system} onChange={v => setSystem(v as System)} options={[{ label: 'Linux', value: 'linux' }, { label: 'Mac', value: 'mac' }]} />
    {byLine ? <ol className="steps">
      <Step n={1} title="Put it on Tailscale"><p>Install Tailscale from <code className="type-code">tailscale.com/download</code> and sign in with the account {computer} uses.</p></Step>
      <Step n={2} title="Paste this line in a terminal there">
        {!got ? <p role="status">Making the line. It looks up its script online, so this can take a minute…</p>
          : got.ok ? <>
            <div className="add-project-runs"><CommandBlock commands={[got.line]} /></div>
            <p>There’s no password or secret in it, so you can send it to yourself. It says what it will change and asks before it starts.</p>
            <p>If the terminal says FAILED, nothing ran: copy the line again. If it fails twice, don’t add this computer yet.</p>
          </> : <Notice tone="error" className="self-stretch [overflow-wrap:anywhere]" action={<Button size="xs" variant="ghost" onClick={() => void load(system)}>Try again</Button>}>There’s no line to paste: {got.error}.{got.fix && ` To put it right: ${got.fix}`}</Notice>}
      </Step>
      {code}
    </ol> : <ol className="steps">
      <Step n={1} title="Paste this line in a terminal there">
        <div className="add-project-runs"><CommandBlock commands={[INSTALL]} /></div>
        <p>It installs what’s missing. You see each change first, and nothing happens without your yes.</p>
        <p>If it shows a Tailscale link, open it and sign in with the account {computer} uses.</p>
      </Step>
      <Step n={2} title={`Look for ${host.split('.')[0] || computer}`}>
        <p>That’s this Ringmaster’s name on Tailscale. If the terminal asks which computer your board is on, pick it.</p>
        {host && <p>Before it adds anything, it shows the whole name. Check that it’s <code className="type-code [overflow-wrap:anywhere]">{host}</code>.</p>}
      </Step>
      {code}
    </ol>}
    {system === 'linux' && <div className="other"><Button size="sm" variant="ghost" onClick={() => setMade(m => !m)}>{made ? 'Use the install line' : 'Use a line made for this board'}</Button>
      {!made && <p>It installs nothing, so the computer needs its programs already.</p>}</div>}
    <Notice tone="caution">You don’t need to open a port, change your router or turn on Tailscale Funnel. If anything asks you to, stop: it isn’t part of this.</Notice>
    {asking.length ? <AskingRows asking={asking} onOpen={onAsk} />
      : <Notice tone="info" role="status" data-waiting="">Waiting for a computer to ask. This page then asks for its code.</Notice>}
  </>;
}
