// Save my files, on the page that says a folder new to Git is set up (T1069): one press lists what would go in and points out
// what may be a password or is very big, the next saves exactly that. What the server says of a file is its name, its
// size and why it's pointed out (core/setup/save.mjs), never what is in it.
import { Button, Checkbox, CommandBlock, Stack } from '@levain/ui-react';
import { useEffect, useRef, useState } from 'react';
import type { Saved, SaveList, SavePoint, SaveRefusal } from '../../../core/setup/folders';
import { saveFiles } from '../api';
import { type Busy, count, Said, size, small } from './parts';

const names = (all: string[], most = 5) => new Intl.ListFormat('en-GB').format(all.length > most ? [...all.slice(0, most), `${all.length - most} more`] : all);
/** What is never saved, and why. */
const Not = ({ not }: { not: SaveList['not'] }) => (not.length > 0 ? <Stack gap="xs"><h2 className="type-label">Won’t be saved</h2>
  <ul className="add-project-list kept" aria-label="Won’t be saved">{not.map(n => <li key={`${n.name} ${n.why}`} className="type-body"><span className="name">{n.name}<small className={small}>{n.why}</small></span></li>)}</ul>
</Stack> : null);

/** `busy`: something on the page is under way, this or what is beside it. `onDone`: saved, or there was nothing to save. */
export function Save({ project, busy, onBusy, onDone }: { project: string; busy: Busy; onBusy: (busy: Busy) => void; onDone: () => void }) {
  const [list, setList] = useState<SaveList | null>(null);
  const [flipped, setFlipped] = useState<number[]>([]); // the pointed-out files that aren't as they start: a likely secret and one too big for GitHub out, another big one in
  const [doing, setDoing] = useState<'' | 'list' | 'save'>('');
  const [no, setNo] = useState<SaveRefusal | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const here = useRef(true), top = useRef<HTMLDivElement>(null);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const startsOut = (p: SavePoint) => !!(p.secret || p.tooLarge), isOut = (p: SavePoint) => startsOut(p) !== flipped.includes(p.i);
  const send = async (press?: Omit<Parameters<typeof saveFiles>[0], 'project'>) => {
    setDoing(press ? 'save' : 'list');
    setNo(null);
    onBusy(press ? 'now' : 'look');
    const r = await saveFiles({ project, ...press });
    if (!here.current) return;
    setDoing('');
    onBusy('');
    if (!r.ok) setNo(r);
    else if ('saved' in r) { setSaved(r); onDone(); }
    else { setList(r); setFlipped([]); if (!r.files && !r.gone) onDone(); }
    top.current?.focus({ preventScroll: true }); // the button pressed has gone, or was disabled
    if (press) top.current?.scrollIntoView?.({ block: 'nearest' });
  };
  const refused = no && <><Said tone="error">{no.error}</Said>{no.command && <CommandBlock commands={[no.command]} />}</>;
  const wrap = (children: React.ReactNode) => <div ref={top} tabIndex={-1} className="add-project-save">{children}</div>;

  if (saved) {
    const { files, gone } = saved.saved, shut = saved.out.filter(f => !saved.still?.includes(f) && !saved.before?.includes(f));
    return wrap(<>
      <Said role="status" tone="info">{files || gone ? `${[files && count(files, 'file'), gone && count(gone, 'deletion')].filter(Boolean).join(' and ')} saved.` : saved.saved.ignore ? '.gitignore saved.' : 'There was nothing left to save.'}</Said>
      {shut.length > 0 && <p className="type-body">Left out: {names(shut)}.{saved.ignored && ` Added to .gitignore, so Git leaves ${shut.length === 1 ? 'it' : 'them'} out from now on.`}</p>}
      {!!saved.before?.length && <p className="type-body">Left out: {names(saved.before)}. {saved.before.length === 1 ? 'It was' : 'They were'} saved before, and {saved.before.length === 1 ? 'that copy stays' : 'those copies stay'} in Git.</p>}
      {!!saved.still?.length && <Said tone="caution">{names(saved.still)} {saved.still.length === 1 ? 'wasn’t' : 'weren’t'} saved, but another .gitignore in this folder tells Git to take {saved.still.length === 1 ? 'it' : 'them'}. Check that file before the next save.</Said>}
      <Not not={saved.not} />
    </>);
  }
  if (!list) return wrap(<>
    <p className="type-body">Workers can’t see your files until they’re saved in Git. You see what would go in first.</p>
    {refused}
    <Button variant="primary" disabled={!!busy} onClick={() => void send()}>{doing ? 'Looking through your files…' : 'Save my files'}</Button>
  </>);
  if (!list.files && !list.gone) return wrap(<><p role="status" className="type-body">{list.not.length ? 'Nothing else here needs saving.' : 'Everything here is saved already.'}</p><Not not={list.not} /></>);

  const out = list.points.filter(isOut), going = list.files - out.length - (list.morePoints ?? 0), bytes = list.size - (list.moreSize ?? 0) - out.reduce((n, p) => n + p.size, 0);
  const idle = going <= 0 && !list.gone && !list.morePoints && out.every(p => p.tracked); // all left out, with nothing to add to .gitignore
  const press = () => void send({ seen: list.seen, take: list.points.filter(p => startsOut(p) && !isOut(p)).map(p => p.i), leave: list.points.filter(p => !startsOut(p) && isOut(p)).map(p => p.i) });
  return wrap(<>
    {list.changed && <Said tone="caution">Your files changed after they were listed, so nothing was saved. This is the list now.</Said>}
    {list.points.length > 0 && <Stack gap="xs">
      <h2 className="type-label">Check {list.points.length === 1 ? 'this one' : 'these'} first</h2>
      <ul className="add-project-list kept points" aria-label="Check these first">{list.points.map(p => <li key={p.i} className="type-body">
        <span className="name">{p.name}<small className={small}>{size(p.size)} · {p.why}{p.tracked && isOut(p) ? '. It was saved before, and that copy stays in Git' : ''}</small></span>
        <Checkbox checked={isOut(p)} disabled={!!doing} onChange={() => setFlipped(f => (f.includes(p.i) ? f.filter(i => i !== p.i) : [...f, p.i]))} label={<>Leave out<span className="sr-only"> {p.name}</span></>} />
      </li>)}</ul>
      {!!list.morePoints && <p className={small}>{count(list.morePoints, 'more file')} {list.morePoints === 1 ? 'is' : 'are'} left out too, for the same reasons.</p>}
      {out.some(p => !p.tracked) && <p className={small}>What you leave out stays in your folder. Its name goes in .gitignore, which is saved too.</p>}
    </Stack>}
    <Stack gap="xs">
      <h2 className="type-label">What’s in the folder</h2>
      <ul className="add-project-list kept" aria-label="What’s in the folder">
        {list.folders.map(f => <li key={f.folder} className="type-body"><span className="name">{f.folder || 'Not in a folder'}</span><span className={'end ' + small}>{count(f.files, 'file')} · {size(f.size)}</span></li>)}
        {!!list.moreFolders && <li className="type-body"><span className="name">{count(list.moreFolders, 'more folder')}</span></li>}
        {list.gone > 0 && <li className="type-body"><span className="name">Deleted since the last save</span><span className={'end ' + small}>{count(list.gone, 'file')}</span></li>}
      </ul>
      <p className={small}>What .gitignore leaves out isn’t listed.</p>
    </Stack>
    <Not not={list.not} />
    {refused}
    <Button variant="primary" disabled={!!busy || idle} onClick={press}>{doing === 'save' ? 'Saving…' : going > 0 ? `Save ${count(going, 'file')}, ${size(bytes)}` : list.gone ? `Save ${count(list.gone, 'deletion')}` : idle ? 'Nothing to save' : 'Save .gitignore only'}</Button>
  </>);
}
