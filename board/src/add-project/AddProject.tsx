// Add a project (T959; T952's study, `project`): the git repos in ~/Projects on the board's computer, those that are
// projects already with a way to open them, and one press that sets up the picked one as `ringmaster init` does. It lies
// over the welcome or the board, which stays as it was underneath; the new project's board then opens in its place.
import { Button, CommandBlock, TextInput } from '@levain/ui-react';
import { Check, FolderGit2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ReposReply } from '../../../core/types';
import { addProject, askRepos, pickProject } from '../api';
import { Logo } from '../ly1/faces';
import { Wordmark } from '../ly1/Wordmark';
import './add-project.css';

const OPEN = 'rm-add-project';
/** Opens the screen, from the welcome, the project menu or the phone's menu. */
export const openAddProject = () => { window.dispatchEvent(new Event(OPEN)); };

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
  const [added, setAdded] = useState<{ project: string; warning: string } | null>(null); // set up, with a Git check missing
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
  const on = shown.some(r => r.folder === picked && r.project === null) ? picked : '';
  const add = async () => {
    setAdding(true);
    setError('');
    const r = await addProject(on);
    if (!here.current) return;
    if (r.ok && !r.warning) return open(r.project);
    setAdding(false);
    screen.current?.focus({ preventScroll: true }); // the pressed button lost it while disabled, and Escape with it
    if (r.ok) return setAdded({ project: r.project, warning: r.warning! });
    setError(r.error);
    void load(); // a lost reply may have been a project added: the list says
  };
  const where = list?.where ?? '~/Projects', computer = list?.computer ?? 'this computer';
  return (
    <div ref={screen} className="add-project" role="dialog" aria-modal="true" aria-labelledby="add-project-title" tabIndex={-1}
      onKeyDown={e => { if (e.key === 'Escape' && !adding) { e.stopPropagation(); onClose(); } }}>
      <header><Logo /><Wordmark /><Button size="sm" variant="ghost" disabled={adding} onClick={onClose}>Cancel</Button></header>
      <main>
        <h1 id="add-project-title">Add a project</h1>
        <p className="lead">{list ? `Git repos in ${where} on ${computer}. ` : ''}Nothing in them is changed until you add one.</p>
        {list && list.repos.length > 0 && <TextInput label="Find a folder" hideLabel placeholder="Find a folder" value={find} onChange={e => setFind(e.target.value)} disabled={adding} />}
        {failed ? <div className="add-project-note" role="alert"><p>{failed}</p><Button size="sm" variant="outline" onClick={() => void load()}>Try again</Button></div>
          : !list ? <p className="add-project-note" role="status">Looking for repos…</p>
            : !shown.length ? <p className="add-project-note" role="status">{list.repos.length ? `No folder here has “${find.trim()}” in its name.` : `There are no Git repos in ${where} yet.`}</p>
              : <ul className="add-project-list" aria-label="Git repos">{shown.map(r => (
                <li key={r.folder}>
                  <button type="button" disabled={adding || !!added} aria-pressed={r.project === null ? r.folder === on : undefined}
                    onClick={() => (r.project === null ? (setPicked(r.folder), setError('')) : open(r.project))}>
                    <FolderGit2 aria-hidden size={18} />
                    <span className="name">{r.folder}<small>{where}/{r.folder}</small></span>
                    {r.project !== null && <span className="end">Already set up · Open</span>}
                    {r.folder === on && <Check aria-hidden size={16} />}
                  </button>
                </li>
              ))}</ul>}
        {list && <div className="add-project-else">
          <p>Kept somewhere else? Run this in its folder on {computer}:</p>
          <CommandBlock commands={['ringmaster init']} />
        </div>}
        {added ? <footer>
          <p className="add-project-error" role="alert">{added.warning}</p>
          <Button variant="primary" onClick={() => open(added.project)}>Open {added.project}</Button>
        </footer> : <footer>
          {error && <p className="add-project-error" role="alert">{error}</p>}
          <Button variant="primary" disabled={!on || adding} onClick={() => void add()}>{adding ? `Adding ${on}…` : on ? `Add ${on}` : 'Add a project'}</Button>
          <p>Adds a .ringmaster folder and two Git checks. Your own files stay as they are.</p>
        </footer>}
      </main>
    </div>
  );
}
