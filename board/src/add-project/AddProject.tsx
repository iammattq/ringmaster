// Add a project (T959; T952's study, `project`): the git repos in a folder on the board's computer, those that are
// projects already with a way to open them, and one press that sets up the picked one as `ringmaster init` does. It lies
// over the welcome or the board, which stays as it was underneath; the new project's board then opens in its place, once
// the page has said what is left to do. One that runs on another computer (T961) gets a page that says so first,
// and one that brings commands of its own (T975) a page that lists them. Since T1058 the list also has the folders that aren't
// in Git yet, the folder it looks in can be changed (Folders.tsx), and a new project can be made there. A name typed also finds
// the folders that can't be added, each with why (T1068). A project on the board with no remote has a second press in its row,
// Put it on GitHub (T1075), which opens the page that has that.
import { Button, CommandBlock, Notice, Stack, TextInput } from '@levain/ui-react';
import { Check, Folder, FolderGit2, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Added, AddFolder, FoldersReply } from '../../../core/setup/folders';
import type { AddRefusal } from '../../../core/types';
import { addProject, askRepos, pickProject } from '../api';
import { Logo } from '../ly1/faces';
import { Wordmark } from '../ly1/Wordmark';
import { Folders } from './Folders';
import { GitHub } from './GitHub';
import { type Busy, muted, Said, small, Top } from './parts';
import { Save } from './Save';
import './add-project.css';

const OPEN = 'rm-add-project';
/** Opens the screen, from the welcome, the project menu or the phone's menu. */
export const openAddProject = () => { window.dispatchEvent(new Event(OPEN)); };

type Row = FoldersReply['folders'][number] & { project?: string | null; github?: boolean };
/** What an add says of the folder in a row: a link's is where it leads. */
const at = ({ folder, leads }: Row, where: string): AddFolder => (leads === undefined ? { in: where, folder } : { in: leads.slice(0, leads.lastIndexOf('/')) || '/', folder });
const pathOf = (r: Row, where: string) => r.leads ?? `${where}/${r.folder}`;

/** Mounted once, beside the board (main.tsx). */
export function AddProject() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener(OPEN, on);
    return () => window.removeEventListener(OPEN, on);
  }, []);
  return open ? createPortal(<Screen onClose={() => setOpen(false)} />, document.body) : null;
}

function Screen({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<FoldersReply | null>(null);
  const [failed, setFailed] = useState(''); // why the list isn't here
  const [find, setFind] = useState('');
  const [view, setView] = useState<'list' | 'new'>('list');
  const [looking, setLooking] = useState(false); // choosing the folder to look in, over either
  const [picked, setPicked] = useState(''); // its path
  const [title, setTitle] = useState(''); // a new project's name, as typed
  const [who, setWho] = useState({ name: '', email: '' }); // for Git, when it doesn't know
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState(''); // why the last add didn't go
  const [added, setAdded] = useState<Added & { ask: AddFolder; before?: boolean } | null>(null); // set up, with more to say; `before`: it was already
  const [away, setAway] = useState<{ ask: AddFolder; runsOn: string } | null>(null); // the picked one that runs on another computer
  // on the page that says it's set up: what is under way, whether its files are saved, and whether GitHub is the next press
  const [busy, setBusy] = useState<Busy>(''), [saved, setSaved] = useState(false), [offer, setOffer] = useState(false);
  const [theirs, setTheirs] = useState<{ ask: AddFolder; commands: NonNullable<AddRefusal['commands']> } | null>(null); // the commands it brings, and the add a yes sends
  const [named, setNamed] = useState<string | null>(null); // this computer's name, as typed
  const screen = useRef<HTMLDivElement>(null), here = useRef(true), loads = useRef(0);
  const load = async () => {
    const mine = ++loads.current;
    setFailed('');
    const r = await askRepos();
    if (!here.current || mine !== loads.current) return; // a later look says more
    if (r.ok) setList(r); else setFailed(r.error);
  };
  useEffect(() => { here.current = true; void load(); return () => { here.current = false; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // what's under it can't be reached meanwhile, and focus goes back to where it was
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null, under = document.getElementById('root');
    if (under) under.inert = true;
    screen.current?.focus({ preventScroll: true });
    return () => { if (under) under.inert = false; if (before?.isConnected) before.focus({ preventScroll: true }); };
  }, []);

  const open = (name: string) => { pickProject(name); onClose(); };
  const where = list?.where ?? '~/Projects', computer = list?.computer ?? 'this computer';
  const wanted = find.trim().toLowerCase(), hit = (r: { folder: string }) => r.folder.toLowerCase().includes(wanted);
  const repos: Row[] = (list?.repos ?? []).filter(hit), folders: Row[] = (list?.folders ?? []).filter(hit), any = !!list && list.repos.length + list.folders.length > 0;
  const cant = wanted ? (list?.cant ?? []).filter(hit) : [], findable = any || !!list?.cant?.length, none = !repos.length && !folders.length && !cant.length;
  const isPick = (r: Row) => pathOf(r, where) === picked && !r.project && !r.runsOn;
  const repo = repos.find(isPick), plain = folders.find(isPick), pick = repo ?? plain, on = pick?.folder ?? '';
  const naming = (view === 'new' || (!!pick && !pick.settings)) && list?.ask !== undefined, name = named ?? list?.ask ?? '';
  const asks = list?.who ?? [], known = asks.every(k => who[k].trim()), told = asks.length > 0 && { who: Object.fromEntries(asks.map(k => [k, who[k].trim()])) };
  const ready = !naming || !!name.trim(), called = naming && { computer: name.trim() };
  // a space typed is a dash in the folder's name; one left at the end is nobody's
  const titled = title.replace(/-+$/, ''), canMake = !adding && !!titled && known && ready && !failed && !list?.problem && !list?.stuck;
  const add = async (ask: AddFolder) => {
    setAdding(true);
    setError('');
    const r = await addProject(ask);
    if (!here.current) return;
    if (r.ok && !r.warning && !r.commit && !r.files && !r.github) return open(r.project);
    setAdding(false);
    screen.current?.focus({ preventScroll: true }); // the pressed button lost it while disabled, and Escape with it
    if (r.ok) { setAway(null); setTheirs(null); screen.current?.scrollTo?.(0, 0); setSaved(false); return setAdded({ ...r, ask }); }
    if (r.commands && r.agree) {
      setTheirs({ ask: { ...ask, agree: r.agree }, commands: r.commands });
      screen.current?.scrollTo?.(0, 0);
      return ask.agree ? setError(r.error) : undefined; // they changed since they were read
    }
    setError(r.error);
    void load(); // a lost reply may have been a project added: the list says
  };
  /** Back at the top, with nothing said yet: the button pressed is gone. */
  const turn = () => { setError(''); screen.current?.scrollTo?.(0, 0); screen.current?.focus({ preventScroll: true }); };
  const see = (to: typeof away) => { setAway(to); setTheirs(null); turn(); };
  const show = (to: typeof view) => { setView(to); turn(); };
  const toList = () => show('list');
  const looked = async (gone: boolean) => { if (!gone) { setPicked(''); setFind(''); } await load(); if (here.current && !gone) { setLooking(false); turn(); } };
  // the name first: it's all a new project needs
  useEffect(() => { if (view === 'new' && !looking) screen.current?.querySelector<HTMLInputElement>('main input')?.focus({ preventScroll: true }); }, [view, looking]);
  const change = <div className="add-project-where">
    <p className="type-body">{view === 'new' ? 'Goes in' : 'Looking in'} <span className="font-medium">{where}</span></p>
    <Button size="sm" variant="ghost" disabled={adding} onClick={() => { setLooking(true); turn(); }}>Change</Button>
    {view === 'list' && <Button size="sm" variant="outline" disabled={adding || !!list?.problem || !!list?.stuck} onClick={() => show('new')}><Plus aria-hidden size={16} />New project</Button>}
  </div>;
  const cantLoad = failed ? <Said tone="error" action={<Button size="sm" variant="ghost" onClick={() => void load()}>Try again</Button>}>{failed}</Said> : null;
  const blocked = list?.problem ?? list?.stuck;
  const nameField = naming && <div className="add-project-name">
    <TextInput label="This computer’s name" value={name} maxLength={40} onChange={e => { setNamed(e.target.value); setError(''); }} disabled={adding} />
    <p className={small}>Saved in the project’s settings, so your other computers can say where it runs. Anyone with the repo can read it. Give each computer its own.</p>
  </div>;
  const signed = asks.length > 0 && <div className="add-project-name">
    {asks.map(k => <TextInput key={k} label={k === 'name' ? 'Your name' : 'Your email'} type={k === 'name' ? 'text' : 'email'} autoComplete={k} value={who[k]} maxLength={200} onChange={e => { setWho({ ...who, [k]: e.target.value }); setError(''); }} disabled={adding} />)}
    <p className={small}>Git puts {asks.length > 1 ? 'these' : 'this'} on each commit, and doesn’t know {asks.length > 1 ? 'them' : 'it'} yet. Kept for this project only.</p>
  </div>;
  // what the picked one needs first, under its row: both are in view, however long the list is
  const asking = (plain && signed) || nameField ? <div className="add-project-asks">{plain && signed}{nameField}</div> : null;
  useEffect(() => { screen.current?.querySelector('.add-project-asks')?.closest('li')?.scrollIntoView?.({ block: 'nearest' }); }, [picked]);
  const rows = (all: Row[], label: string) => <ul className="add-project-list" aria-label={label}>{all.map(r => {
    const path = pathOf(r, where), Icon = r.project === undefined ? Folder : FolderGit2;
    return <li key={path} className={r.github ? 'two' : undefined}>
      <button type="button" className="type-body" disabled={adding} aria-pressed={r.project || r.runsOn ? undefined : r === pick}
        onClick={() => (r.project ? open(r.project) : r.runsOn ? see({ ask: { ...at(r, where), ...(r.project === undefined && { start: true }) }, runsOn: r.runsOn }) : (setPicked(path), setError('')))}>
        <Icon aria-hidden size={18} />
        <span className="name">{r.folder}<small className={small}>{path}</small></span>
        {r.project && <span className={'end ' + small}>Already set up · Open</span>}
        {r.runsOn && <span className={'end ' + small}>Runs on {r.runsOn}</span>}
        {r === pick && <Check aria-hidden size={16} />}
      </button>
      {r.project && r.github && <button type="button" className="more type-body-sm font-medium" disabled={adding} aria-label={`Put it on GitHub: ${r.project}`} onClick={() => { setSaved(false); setOffer(false); setAdded({ ok: true, project: r.project!, github: true, before: true, ask: at(r, where) }); turn(); }}>Put it on GitHub</button>}
      {r === pick && asking}
    </li>;
  })}</ul>;
  return (
    <div ref={screen} className="add-project" role="dialog" aria-modal="true" aria-labelledby="add-project-title" tabIndex={-1}
      onKeyDown={e => { if (e.key === 'Escape' && !adding && busy !== 'now') { e.stopPropagation(); if (looking) { setLooking(false); turn(); } else if (view === 'new' && !added) toList(); else onClose(); } }}>
      <header><Logo /><Wordmark /><Button size="sm" variant="ghost" disabled={adding || busy === 'now'} onClick={onClose}>{added ? 'Close' : 'Cancel'}</Button></header>
      {added ? <main>
        <Top title={`${added.project} is set up`}>{added.files ? `${added.ask.folder} is in Git now${saved ? '' : ', and your files are as they were'}.` : `It runs on ${computer}.`}</Top>
        {added.warning && <Said tone="caution">{added.warning}</Said>}
        {added.commit && <div className="add-project-commit"><p role="status" className="type-body">{added.ask.start || added.ask.make ? 'Ringmaster’s own settings couldn’t be committed for you. Run this:' : 'Commit this, then push, so your other computers know:'}</p><CommandBlock commands={[added.commit]} /></div>}
        {added.files && <Save project={added.project} busy={busy} onBusy={setBusy} onDone={() => setSaved(true)} />}
        {added.github && <GitHub project={added.project} now={!added.files || saved} asked={added.before} busy={busy} onBusy={setBusy} onOffer={setOffer} />}
        <footer><Button variant={(added.files && !saved) || offer ? 'outline' : 'primary'} disabled={busy === 'now'} onClick={() => open(added.project)}>Open {added.project}</Button></footer>
      </main> : looking ? <Folders computer={computer} make={view === 'new'} back={() => { setLooking(false); turn(); }} looked={looked} />
      : theirs ? <main>
        <Top title={`${theirs.ask.folder} brings its own commands`}>Ringmaster would run them on {computer}, or on the PC it sends work to. They were written by whoever made the {theirs.ask.start ? 'folder' : 'repo'}, so add it only if you trust them.</Top>
        <Stack as="ul" gap="sm" className="add-project-runs" aria-label="Its commands">
          {[...new Set(theirs.commands.map(c => c.when))].map(when => <li key={when}><Stack gap="2xs">
            <p className="type-label">{when}</p>
            <CommandBlock commands={theirs.commands.filter(c => c.when === when).map(c => c.run)} />
          </Stack></li>)}
        </Stack>
        <footer>
          {error && <Said tone="error">{error}</Said>}
          <Button variant="primary" disabled={adding} onClick={() => see(null)}>Back to the list</Button>
          <Button variant="ghost" disabled={adding} onClick={() => void add(theirs.ask)}>{adding ? `Adding ${theirs.ask.folder}…` : `Add ${theirs.ask.folder} with these commands`}</Button>
        </footer>
      </main> : away ? <main>
        <Top title={`${away.ask.folder} already runs on ${away.runsOn}`}>It’s set up there, with its own board and PM. You’re connected to {computer}. Connect to {away.runsOn} to carry on where you left off.</Top>
        <div className="add-project-else">
          <p className={small}>To find its board’s address, run this on {away.runsOn}. It shows the address and a QR code:</p>
          <CommandBlock commands={['ringmaster phone']} />
        </div>
        <ul className="add-project-list kept" aria-label="What each computer has">
          <li className="type-body"><span className="name">Comes with the repo<small className={small}>Decisions, briefs and settings, once they’re committed</small></span><span className={'end ' + small}>Both</span></li>
          <li className="type-body"><span className="name">Stays on {away.runsOn}<small className={small}>What’s waiting on you, your answers, ideas and the queue</small></span><span className={'end ' + small}>{away.runsOn} only</span></li>
        </ul>
        <Notice tone="caution">Setting it up on {computer} too makes a second board and a second PM. Neither would know what the other is doing.</Notice>
        {away.ask.start && signed}
        <footer>
          {error && <Said tone="error">{error}</Said>}
          <Button variant="primary" disabled={adding} onClick={() => see(null)}>Back to the list</Button>
          <Button variant="ghost" disabled={adding || (away.ask.start && !known)} onClick={() => void add({ ...away.ask, anyway: true, ...(away.ask.start && told) })}>{adding ? `Adding ${away.ask.folder}…` : `Set it up on ${computer} anyway`}</Button>
        </footer>
      </main> : view === 'new' ? <main>
        <Top title="New project">Makes an empty folder with Git in it, and opens its board.</Top>
        <form id="add-project-new" onSubmit={e => { e.preventDefault(); if (canMake) void add({ in: where, folder: titled, make: true, ...called, ...told }); }}>
          <TextInput label="Name" value={title} maxLength={60} autoComplete="off" spellCheck={false} onChange={e => { setTitle(e.target.value.trimStart().replace(/\s/g, '-')); setError(''); }} disabled={adding} />
        </form>
        {change}
        {cantLoad ?? (blocked && <Said tone="caution">{blocked}</Said>)}
        {signed}
        {nameField}
        <footer>
          {error && <Said tone="error">{error}</Said>}
          <Button type="submit" form="add-project-new" variant="primary" disabled={!canMake}>{adding ? `Making ${titled}…` : titled ? `Make ${titled}` : 'Make a project'}</Button>
          <Button variant="ghost" disabled={adding} onClick={toList}>Back to the list</Button>
        </footer>
      </main> : <main>
        <Top title="Add a project">Folders on {computer}. Nothing in them is changed until you add one.</Top>
        {list && change}
        {findable && <TextInput label="Find a folder" hideLabel placeholder="Find a folder" value={find} onChange={e => setFind(e.target.value)} disabled={adding} />}
        {cantLoad ? cantLoad
          : !list ? <p className={small} role="status">Looking for folders…</p>
            : list.problem ? <Said tone="caution">{list.problem}</Said>
              : none && findable && wanted ? <p className={small} role="status">No folder here has “{find.trim()}” in its name.</p>
              : none && list.stuck ? null
              : none ? <p className={small} role="status">{list.missing ? `There’s no ${where} folder yet. A new project makes it.` : `There’s nothing to add in ${where} yet.`}</p>
                : <>
                  {repos.length > 0 && rows(repos, 'Git repos')}
                  {folders.length > 0 && <Stack gap="xs"><h2 className="type-label">Not in Git yet</h2>{rows(folders, 'Not in Git yet')}</Stack>}
                  {cant.length > 0 && <Stack gap="xs"><h2 className="type-label">Can’t be added</h2><ul className="add-project-list cant" aria-label="Can’t be added">{cant.map(({ folder, leads, why }) => <li key={leads ?? folder}>
                    <div className="row type-body"><Folder aria-hidden size={18} /><span className="name">{folder}<small className={small}>{why}</small></span></div>
                  </li>)}</ul></Stack>}
                </>}
        {!cantLoad && list?.stuck && <p className={small}>{list.stuck}.</p>}
        <footer>
          {error && <Said tone="error">{error}</Said>}
          <Button variant="primary" disabled={!pick || adding || !ready || (!!plain && !known)} onClick={() => { if (pick) void add({ ...at(pick, where), ...(plain && { start: true, ...told }), ...called }); }}>{adding ? `Adding ${on}…` : on ? `Add ${on}` : 'Add a project'}</Button>
          <p className={small} role="status">{plain ? `${on} isn’t in Git yet. Ringmaster will start Git in it, and commit only its own settings.` : 'Adds a .ringmaster folder and two Git checks.'} Your own files stay as they are.</p>
        </footer>
      </main>}
    </div>
  );
}
