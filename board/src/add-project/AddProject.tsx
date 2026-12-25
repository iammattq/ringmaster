// Add a project (T959; T952's study, `project`): the git repos in ~/Projects on the board's computer, those that are
// projects already with a way to open them, and one press that sets up the picked one as `ringmaster init` does. It lies
// over the welcome or the board, which stays as it was underneath; the new project's board then opens in its place, once
// the page has shown how to commit its settings. One that runs on another computer (T961) gets a page that says so first,
// and one that brings commands of its own (T975) a page that lists them.
import { Button, CommandBlock, Notice, type NoticeProps, Stack, TextInput } from '@levain/ui-react';
import { Check, FolderGit2 } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AddRefusal, AddRequest, ReposReply } from '../../../core/types';
import { addProject, askRepos, pickProject } from '../api';
import { Logo } from '../ly1/faces';
import { Wordmark } from '../ly1/Wordmark';
import './add-project.css';

const OPEN = 'rm-add-project';
/** Opens the screen, from the welcome, the project menu or the phone's menu. */
export const openAddProject = () => { window.dispatchEvent(new Event(OPEN)); };

const muted = 'text-[var(--color-text-muted)]', small = 'type-body-sm ' + muted;
/** A screen's title, and what it's about. */
const Top = ({ title, children }: { title: string; children: ReactNode }) => (
  <Stack gap="2xs"><h1 id="add-project-title" className="type-heading-2">{title}</h1><p className={'type-body text-pretty ' + muted}>{children}</p></Stack>
);
/** Why something didn't go, or what is still off: said aloud, and as wide as the foot it's in. */
const Said = (p: NoticeProps) => <Notice role="alert" {...p} className="self-stretch text-left [overflow-wrap:anywhere]" />;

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
  const [list, setList] = useState<ReposReply | null>(null);
  const [failed, setFailed] = useState(''); // why the list isn't here
  const [find, setFind] = useState('');
  const [picked, setPicked] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState(''); // why the last add didn't go
  const [added, setAdded] = useState<{ project: string; warning?: string; commit?: string } | null>(null); // set up, with more to say
  const [away, setAway] = useState<{ folder: string; runsOn: string } | null>(null); // the picked one that runs on another computer
  const [theirs, setTheirs] = useState<{ ask: AddRequest; commands: NonNullable<AddRefusal['commands']> } | null>(null); // the commands it brings, and the add a yes sends
  const [named, setNamed] = useState<string | null>(null); // this computer's name, as typed
  const screen = useRef<HTMLDivElement>(null), here = useRef(true);
  const load = async () => {
    setFailed('');
    const r = await askRepos();
    if (!here.current) return;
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
  const shown = (list?.repos ?? []).filter(r => r.folder.toLowerCase().includes(find.trim().toLowerCase()));
  const pick = shown.find(r => r.folder === picked && r.project === null && !r.runsOn), on = pick?.folder ?? '';
  const naming = !!pick && !pick.settings && list?.ask !== undefined, name = named ?? list?.ask ?? '';
  const add = async (ask: AddRequest) => {
    setAdding(true);
    setError('');
    const r = await addProject(ask);
    if (!here.current) return;
    if (r.ok && !r.warning && !r.commit) return open(r.project);
    setAdding(false);
    screen.current?.focus({ preventScroll: true }); // the pressed button lost it while disabled, and Escape with it
    if (r.ok) { setAway(null); setTheirs(null); return setAdded(r); }
    if (r.commands && r.agree) {
      setTheirs({ ask: { ...ask, agree: r.agree }, commands: r.commands });
      screen.current?.scrollTo?.(0, 0);
      return ask.agree ? setError(r.error) : undefined; // they changed since they were read
    }
    setError(r.error);
    void load(); // a lost reply may have been a project added: the list says
  };
  const see = (to: typeof away) => { setAway(to); setTheirs(null); setError(''); screen.current?.scrollTo?.(0, 0); screen.current?.focus({ preventScroll: true }); };
  const where = list?.where ?? '~/Projects', computer = list?.computer ?? 'this computer';
  return (
    <div ref={screen} className="add-project" role="dialog" aria-modal="true" aria-labelledby="add-project-title" tabIndex={-1}
      onKeyDown={e => { if (e.key === 'Escape' && !adding) { e.stopPropagation(); onClose(); } }}>
      <header><Logo /><Wordmark /><Button size="sm" variant="ghost" disabled={adding} onClick={onClose}>Cancel</Button></header>
      {theirs ? <main>
        <Top title={`${theirs.ask.folder} brings its own commands`}>Ringmaster would run them on {computer}, or on the PC it sends work to. They were written by whoever made the repo, so add it only if you trust them.</Top>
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
        <Top title={`${away.folder} already runs on ${away.runsOn}`}>It’s set up there, with its own board and PM. You’re connected to {computer}. Connect to {away.runsOn} to carry on where you left off.</Top>
        <div className="add-project-else">
          <p className={small}>To find its board’s address, run this on {away.runsOn}. It shows the address and a QR code:</p>
          <CommandBlock commands={['ringmaster phone']} />
        </div>
        <ul className="add-project-list kept" aria-label="What each computer has">
          <li className="type-body"><span className="name">Comes with the repo<small className={small}>Decisions, briefs and settings, once they’re committed</small></span><span className={'end ' + small}>Both</span></li>
          <li className="type-body"><span className="name">Stays on {away.runsOn}<small className={small}>What’s waiting on you, your answers, ideas and the queue</small></span><span className={'end ' + small}>{away.runsOn} only</span></li>
        </ul>
        <Notice tone="caution">Setting it up on {computer} too makes a second board and a second PM. Neither would know what the other is doing.</Notice>
        <footer>
          {error && <Said tone="error">{error}</Said>}
          <Button variant="primary" disabled={adding} onClick={() => see(null)}>Back to the list</Button>
          <Button variant="ghost" disabled={adding} onClick={() => void add({ folder: away.folder, anyway: true })}>{adding ? `Adding ${away.folder}…` : `Set it up on ${computer} anyway`}</Button>
        </footer>
      </main> : <main>
        <Top title="Add a project">{list ? `Git repos in ${where} on ${computer}. ` : ''}Nothing in them is changed until you add one.</Top>
        {list && list.repos.length > 0 && <TextInput label="Find a folder" hideLabel placeholder="Find a folder" value={find} onChange={e => setFind(e.target.value)} disabled={adding} />}
        {failed ? <Said tone="error" action={<Button size="sm" variant="ghost" onClick={() => void load()}>Try again</Button>}>{failed}</Said>
          : !list ? <p className={small} role="status">Looking for repos…</p>
            : !shown.length ? <p className={small} role="status">{list.repos.length ? `No folder here has “${find.trim()}” in its name.` : `There are no Git repos in ${where} yet.`}</p>
              : <ul className="add-project-list" aria-label="Git repos">{shown.map(r => (
                <li key={r.folder}>
                  <button type="button" className="type-body" disabled={adding || !!added} aria-pressed={r.project === null && !r.runsOn ? r.folder === on : undefined}
                    onClick={() => (r.project !== null ? open(r.project) : r.runsOn ? see({ folder: r.folder, runsOn: r.runsOn }) : (setPicked(r.folder), setError('')))}>
                    <FolderGit2 aria-hidden size={18} />
                    <span className="name">{r.folder}<small className={small}>{where}/{r.folder}</small></span>
                    {r.project !== null && <span className={'end ' + small}>Already set up · Open</span>}
                    {r.runsOn && <span className={'end ' + small}>Runs on {r.runsOn}</span>}
                    {r.folder === on && <Check aria-hidden size={16} />}
                  </button>
                </li>
              ))}</ul>}
        {list && <div className="add-project-else">
          <p className={small}>Kept somewhere else? Run this in its folder on {computer}:</p>
          <CommandBlock commands={['ringmaster init']} />
        </div>}
        {added ? <footer>
          {added.warning && <Said tone="caution">{added.warning}</Said>}
          {added.commit && <div className="add-project-commit"><p role="status" className={small}>{!added.warning && `${added.project} is set up. `}Commit this, then push, so your other computers know:</p><CommandBlock commands={[added.commit]} /></div>}
          <Button variant="primary" onClick={() => open(added.project)}>Open {added.project}</Button>
        </footer> : <footer>
          {error && <Said tone="error">{error}</Said>}
          {naming && <div className="add-project-name">
            <TextInput label="This computer’s name" value={name} maxLength={40} onChange={e => { setNamed(e.target.value); setError(''); }} disabled={adding} />
            <p className={small}>Saved in the project’s settings, so your other computers can say where it runs. Anyone with the repo can read it. Give each computer its own.</p>
          </div>}
          <Button variant="primary" disabled={!on || adding || (naming && !name.trim())} onClick={() => void add({ folder: on, ...(naming && { computer: name.trim() }) })}>{adding ? `Adding ${on}…` : on ? `Add ${on}` : 'Add a project'}</Button>
          <p className={small}>Adds a .ringmaster folder and two Git checks. Your own files stay as they are.</p>
        </footer>}
      </main>}
    </div>
  );
}
