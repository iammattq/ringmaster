// Which folder Add a project looks in (T1058): the folders in one place, a way up, and a box for a path. Nothing is kept until
// "Look here"; the board then remembers it on its computer.
import { Button, TextInput } from '@levain/ui-react';
import { ArrowUp, ChevronRight, Folder, FolderGit2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { BrowseReply } from '../../../core/setup/folders';
import { askFolders, lookIn } from '../api';
import { Said, small, Top } from './parts';

/** `make`: for a new project, which goes in the folder. `looked`: it is the one now, `gone` when this page was left before the board said so. */
export function Folders({ computer, make, back, looked }: { computer: string; make: boolean; back: () => void; looked: (gone: boolean) => Promise<void> }) {
  const [at, setAt] = useState<BrowseReply | null>(null);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [going, setGoing] = useState(false); // to another folder: the box still has the last one
  const page = useRef<HTMLElement>(null), turn = useRef(0);
  const go = async (to?: string) => {
    const mine = ++turn.current;
    setError('');
    setGoing(true);
    const r = await askFolders(to);
    if (mine !== turn.current) return; // another was pressed since, or this page has gone
    setGoing(false);
    if (!r.ok) return setError(r.error);
    setAt(r);
    setTyped(r.where);
    if (to === undefined) return;
    const screen = page.current?.parentElement; // the row pressed is gone
    screen?.scrollTo?.(0, 0);
    screen?.focus({ preventScroll: true });
  };
  useEffect(() => { void go(); return () => { turn.current++; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const here = async () => {
    const mine = ++turn.current;
    setBusy(true);
    setError('');
    const why = await lookIn(typed.trim());
    if (!why) return looked(mine !== turn.current);
    if (mine !== turn.current) return;
    setBusy(false);
    setError(why);
  };
  return <main ref={page}>
    <Top title={make ? 'Where it goes' : 'Where to look'}>Pick the folder you keep projects in. Ringmaster remembers it on {computer}.</Top>
    <form className="add-project-path" onSubmit={e => { e.preventDefault(); if (typed.trim() && !busy) void go(typed.trim()); }}>
      <TextInput label="Folder" value={typed} maxLength={4096} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={e => { setTyped(e.target.value); setError(''); }} disabled={busy} />
      <Button type="submit" variant="outline" disabled={busy || !typed.trim() || typed.trim() === at?.where}>Open</Button>
    </form>
    {at && <ul className="add-project-list" aria-label={`Folders in ${at.where}`}>
      {at.up !== null && <li><button type="button" className="type-body" disabled={busy} onClick={() => void go(at.up!)}><ArrowUp aria-hidden size={18} /><span className="name">{`Up to ${at.up}`}</span></button></li>}
      {at.folders.map(f => { const to = f.leads ?? `${at.where}/${f.folder}`; return <li key={to}>{f.git
        ? <div className="row type-body"><FolderGit2 aria-hidden size={18} /><span className="name">{f.folder}</span><span className={'end ' + small}>Git repo</span></div>
        : <button type="button" className="type-body" disabled={busy} onClick={() => void go(to)}><Folder aria-hidden size={18} /><span className="name">{f.folder}{f.leads && <small className={small}>{f.leads}</small>}</span><ChevronRight aria-hidden size={16} /></button>}</li>; })}
    </ul>}
    {at ? !at.folders.length && <p className={small} role="status">No folders in {at.where} yet.</p> : !error && <p className={small} role="status">Looking for folders…</p>}
    <footer>
      {error && <Said tone="error">{error}</Said>}
      <Button variant="primary" disabled={busy || going || !typed.trim()} onClick={() => void here()}>{make ? 'Put it here' : 'Look here'}</Button>
      <Button variant="ghost" disabled={busy} onClick={back}>Back</Button>
    </footer>
  </main>;
}
