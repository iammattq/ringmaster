// Settings (T957): the phones approved to open the board over Tailscale, each with Remove, and how to connect another. A
// removed one is refused at its next request (core/board/server.mjs). Beside them, the computers that run jobs (T991,
// Computers.tsx), whose pages take the list's place. It lies over the board as Add a project does, in
// that screen's look (add-project.css).
import { Button, CommandBlock } from '@levain/ui-react';
import { Settings as Gear, Smartphone } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { DevicesReply } from '../../../core/types';
import '../add-project/add-project.css';
import { askDevices } from '../api';
import { useAsking } from '../join/ask';
import { Join } from '../join/Join';
import { Logo } from '../ly1/faces';
import { Wordmark } from '../ly1/Wordmark';
import { day } from '../time';
import { AddComputer, Back, ComputerPage, Computers, useComputers } from './Computers';
import { Removed } from './Removal';
import './settings.css';

const OPEN = 'rm-settings';
/** Opens the screen, from the desktop's bar or the phone's menu. */
export const openSettings = () => { window.dispatchEvent(new Event(OPEN)); };

/** The desktop bar's way in. */
export const SettingsButton = () => (
  <button type="button" aria-label="Settings" title="Settings" aria-haspopup="dialog" onClick={openSettings} className="pool-button"><Gear aria-hidden size={16} /></button>
);

/** Mounted once, beside the board (main.tsx). `project`: the one it shows, which a new computer is offered first. */
export function Settings({ project }: { project?: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener(OPEN, on);
    return () => window.removeEventListener(OPEN, on);
  }, []);
  return open ? createPortal(<Screen project={project} onClose={() => setOpen(false)} />, document.body) : null;
}

/** "today", or "on 12 Dec". */
const on = (iso: string) => (new Date(iso).toDateString() === new Date().toDateString() ? 'today' : `on ${day(iso)}`);

/** Whether a phone gets notifications, and where from; the iPhone app says the same (ios/Ringmaster/Tabs/SettingsData.swift). */
export const notifies = (d: DevicesReply['devices'][number], appleKey?: boolean) =>
  d.app ? (!d.notify ? 'Notifications off' : appleKey ? 'Notifications on' : 'Notifications on, but this computer has no Apple key to send them with')
    : d.notify ? (d.inApp ? 'Its notifications come from the app' : 'Notifications on') : null;

function Screen({ project, onClose }: { project?: string; onClose: () => void }) {
  const [list, setList] = useState<DevicesReply | null>(null);
  const [error, setError] = useState(''); // why the list isn't here, or why a phone wasn't removed
  const [asked, setAsked] = useState(''); // the phone whose Remove was pressed: it asks once more
  const [removing, setRemoving] = useState(false);
  const [page, setPage] = useState(''); // a computer's id, 'add', 'ask:' and a request's id, or '' for the list
  const computers = useComputers(), computer = computers.data?.computers.find(c => c.id === page), removed = computers.data?.removed?.find(c => c.id === page);
  const joins = useAsking(), asking = joins.data?.asking ?? [];
  const screen = useRef<HTMLDivElement>(null), here = useRef(true);
  const load = async (remove?: string) => {
    setError('');
    const r = await askDevices(remove);
    // a phone can be removed though the reply is an error (its notifications weren't dropped), so the list is asked for again
    const now = r.ok || !remove ? r : await askDevices();
    if (here.current) { if (now.ok) setList(now); if (!r.ok) setError(r.error); }
    return r.ok;
  };
  useEffect(() => { here.current = true; void load(); return () => { here.current = false; }; }, []);
  // a phone approved while this is open: the check below knows first
  const paired = computers.data?.checks.find(c => c.id === 'phone')?.ok;
  useEffect(() => { if (list && paired !== undefined && paired !== list.devices.length > 0) void load(); }, [paired]); // eslint-disable-line react-hooks/exhaustive-deps
  // what's under it can't be reached meanwhile, and focus goes back to where it was
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null, under = document.getElementById('root');
    if (under) under.inert = true;
    screen.current?.focus({ preventScroll: true });
    return () => { if (under) under.inert = false; if (before?.isConnected) before.focus({ preventScroll: true }); };
  }, []);
  const go = (to: string) => { setPage(to); setAsked(''); screen.current?.scrollTo?.(0, 0); screen.current?.focus({ preventScroll: true }); };
  const goAsk = (id: string) => go('ask:' + id);
  // Add a computer gives way to the one that asks; of more than one, the designer picks
  const only = asking.length === 1 ? asking[0]!.id : '';
  useEffect(() => { if (page === 'add' && only) goAsk(only); }, [page, only]); // eslint-disable-line react-hooks/exhaustive-deps
  const ask = (id: string) => { setAsked(id); screen.current?.focus({ preventScroll: true }); }; // the pressed button is gone
  const remove = async (d: DevicesReply['devices'][number]) => {
    setRemoving(true);
    const gone = await load(d.id);
    if (!here.current) return;
    void computers.again(); // the last phone gone, also when the reply was an error, a computer can't be added
    if (gone && d.here) return location.reload(); // this one: the board gives it the page a phone that isn't approved gets
    setRemoving(false);
    ask('');
  };
  return (
    <div ref={screen} className="add-project settings" role="dialog" aria-modal="true" aria-labelledby="settings-title" tabIndex={-1}
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); if (page) go(''); else if (asked && !removing) ask(''); else if (!removing) onClose(); } }}>
      <header><Logo /><Wordmark /><Button size="sm" variant="ghost" onClick={onClose}>Close</Button></header>
      {page === 'add' ? <main><AddComputer computer={computers.data?.computer ?? 'this computer'} host={computers.data?.host ?? ''} asking={asking} onAsk={goAsk} onBack={() => go('')} /></main> : page.startsWith('ask:') ? <main><Join key={page} id={page.slice(4)} {...joins} project={project} onOpen={goAsk} onBack={() => go('')} onChange={() => void computers.again()} /></main> : computer ? <main><ComputerPage key={page} computer={computer} board={computers.data!.computer} onBack={() => go('')} onChange={computers.again} onRemove={() => { void load(); return computers.again(); }} /></main> : removed ? <main><Back onBack={() => go('')} /><Removed computer={removed} board={computers.data!.computer} onBack={() => go('')} /></main> : <main>
        <h1 id="settings-title">Settings</h1>
        <section aria-labelledby="settings-phones">
          <h2 id="settings-phones">Phones</h2>
          <p className="lead">Each phone is approved once, with a code from this board’s computer. A removed one can’t open the board or get its notifications.</p>
          {!list ? (error ? <div className="add-project-note" role="alert"><p>{error}</p><Button size="sm" variant="outline" onClick={() => void load()}>Try again</Button></div>
            : <p className="add-project-note" role="status">Looking for phones…</p>)
            : !list.devices.length ? <p className="add-project-note" role="status">No phone is approved yet.</p>
              : <ul className="add-project-list kept" aria-label="Approved phones">{list.devices.map(d => (
                <li key={d.id} data-device={d.id}>
                  <Smartphone aria-hidden size={18} />
                  <span className="name">{d.name}{d.here && ' (this one)'}
                    <small>{asked === d.id ? (d.here ? 'You’ll need a new code to come back.' : 'It’ll need a new code to come back.') : `Approved ${on(d.added)} · Last here ${on(d.seen)}`}</small>
                    {asked !== d.id && notifies(d, list.appleKey) && <small>{notifies(d, list.appleKey)}</small>}</span>
                  {asked === d.id ? <span className="ask">
                    <Button size="sm" variant="ghost" disabled={removing} onClick={() => ask('')}>Keep</Button>
                    <Button size="sm" variant="danger" disabled={removing} aria-label={`Remove ${d.name} now`} onClick={() => void remove(d)}>{removing ? 'Removing…' : 'Remove'}</Button>
                  </span> : <Button size="sm" variant="ghost" disabled={removing} aria-label={`Remove ${d.name}`} onClick={() => ask(d.id)}>Remove</Button>}
                </li>
              ))}</ul>}
          {list && error && <p className="add-project-error" role="alert">{error}</p>}
          <div className="add-project-else">
            <p>To connect a phone, run this on the board’s computer, then scan the code it shows: with the phone’s camera for Safari, or in the Ringmaster app for the app. Each needs its own code:</p>
            <CommandBlock commands={['ringmaster phone']} />
            {list?.host && <p>Its address there is https://{list.host}</p>}
          </div>
        </section>
        <Computers {...computers} asking={asking} onAsk={goAsk} onOpen={go} onAdd={() => go('add')} />
      </main>}
    </div>
  );
}
