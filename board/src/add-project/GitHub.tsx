// Put it on GitHub, on the page that says a project with no remote is set up (T1069): whose account, the repo's name and that
// it's private, with what may not belong there pointed out, then one press makes the repo and uploads what is saved. What
// Ringmaster's push check would stop is listed (core/setup/github.mjs). A secret is named in place of the button: what kind it is,
// never the thing. Names, addresses, paths and computers are each shown, and the press can let those through (T1075).
import { Button, CommandBlock, Stack, TextInput } from '@levain/ui-react';
import { useEffect, useRef, useState } from 'react';
import type { GitHubFound, GitHubLook, GitHubReady, GitHubRefusal, GitHubRepo } from '../../../core/setup/folders';
import { putOnGitHub } from '../api';
import { type Busy, count, Said, size, small } from './parts';

const Rows = ({ label, rows, more }: { label: string; rows: { key: string; name: string; why: string }[]; more?: number }) => <ul className="add-project-list kept points" aria-label={label}>
  {rows.map(r => <li key={r.key} className="type-body"><span className="name">{r.name}<small className={small}>{r.why}</small></span></li>)}
  {!!more && <li className="type-body"><span className="name">{count(more, 'more', 'more')}</span></li>}
</ul>;

const WHAT: Record<GitHubFound['kind'], string> = { 'private name': 'a private project’s name', email: 'someone’s email address', 'home path': 'your home folder’s path', host: 'one of your computers' };
/** What it is, how many places it's in, and one of them. */
const placed = ({ kind, n, files, where }: GitHubFound) =>
  `${WHAT[kind]} · ${count(n, 'place')}${n > 1 && files ? ` in ${count(files, 'file')}` : ''}${n > 1 ? ', such as' : ':'} ${where.line ? `line ${where.line} of ` : ''}${files ? where.name : where.name[0]!.toLowerCase() + where.name.slice(1)}, commit ${where.commit.slice(0, 7)}`;
const FEW = 8;
/** Each thing found, all of them once opened: what is let through can be read first. */
function Found({ found }: { found: GitHubFound[] }) {
  const [all, setAll] = useState(false);
  return <ul className="add-project-list kept points found" aria-label="Names and addresses in it">
    {(all ? found : found.slice(0, FEW)).map(f => <li key={`${f.kind} ${f.value}`} className="type-body"><span className="name">{f.value}<small className={small}>{placed(f)}</small></span></li>)}
    {found.length > FEW && <li><Button size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>{all ? `Show the first ${FEW}` : `Show all ${found.length.toLocaleString('en-CA')}`}</Button></li>}
  </ul>;
}

/** `now`: nothing is left to save before it, so it looks by itself; until then a press has it look. `onOffer`: whether its button is the next thing to press. `asked`: it was opened for this,
 *  so it answers for a project that has a remote by now too. */
export function GitHub({ project, now, asked, busy, onBusy, onOffer }: { project: string; now: boolean; asked?: boolean; busy: Busy; onBusy: (busy: Busy) => void; onOffer: (offer: boolean) => void }) {
  const [look, setLook] = useState<GitHubLook | null>(null);
  const [typed, setTyped] = useState<string | null>(null); // the repo's name, once it's changed
  const [doing, setDoing] = useState<Busy>('');
  const [no, setNo] = useState<GitHubRefusal | null>(null);
  const [done, setDone] = useState<{ repo: GitHubRepo; unsaved: number; early: boolean } | null>(null);
  const here = useRef(true), top = useRef<HTMLElement>(null);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const ready = look && 'account' in look ? look : null, name = ready?.made ? ready.made.name.split('/')[1]! : typed ?? ready?.name ?? '';
  const send = async (press?: GitHubReady, byHand = true) => {
    const as: Busy = press ? 'now' : 'look';
    setDoing(as); onBusy(as); setNo(null);
    const r = await putOnGitHub({ project, ...(press && { name: name.trim(), account: press.account, head: press.head, ...(press.found.length && { anyway: press.found.map(({ kind, value }) => ({ kind, value })) }) }) });
    if (!here.current) return;
    setDoing(''); onBusy('');
    if (!r.ok) {
      setNo(r);
      // the repo is there now, with what was let through kept for it, so the next press uploads to it; or it's gone, so the next one makes it
      if (press && (r.made || r.forget)) setLook({ ...press, made: r.made, ...(r.made && { found: [] }) });
    } else if ('done' in r) setDone({ repo: r.done, unsaved: r.unsaved, early: !now });
    else setLook(r);
    if (!byHand) return;
    top.current?.focus({ preventScroll: true }); // the button pressed has gone, or was disabled
    top.current?.scrollIntoView?.({ block: 'nearest' });
  };
  useEffect(() => { if (now && !done) void send(undefined, false); }, [now]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (no?.taken) top.current?.querySelector('input')?.focus({ preventScroll: true }); }, [no]); // to type another
  const stopped = !!ready && (ready.stops.length > 0 || !!ready.tooLarge || !!ready.lfs), can = !!ready?.head && !stopped && !done;
  useEffect(() => { onOffer(can); }, [can]); // eslint-disable-line react-hooks/exhaustive-deps

  const wrap = (children: React.ReactNode) => <section ref={top} tabIndex={-1} aria-labelledby="add-project-github" className="add-project-save"><h2 id="add-project-github" className="type-label">Put it on GitHub</h2>{children}</section>;
  const refused = no && <><Said tone="error">{no.error}</Said>{no.command && <CommandBlock commands={[no.command]} />}</>;
  const again = <Button variant="outline" disabled={!!busy} onClick={() => void send()}>{doing ? 'Looking…' : 'Look again'}</Button>;
  const wait = doing === 'look' && <p role="status" className={small}>Checking everything that’s saved, earlier versions too. With a long history this can take a few minutes.</p>;

  if (done) return wrap(<>
    <Said role="status" tone="info">It’s on GitHub, in a private repo.</Said>
    <p className="type-body"><a href={done.repo.url} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4">{done.repo.url}</a></p>
    {done.unsaved > 0 && (done.early && now ? <p className={small}>What was saved after that isn’t there yet. It goes with your next push.</p> : <p className={small}>{count(done.unsaved, 'file')} here {done.unsaved === 1 ? 'isn’t' : 'aren’t'} saved in Git, so {done.unsaved === 1 ? 'it' : 'they'} didn’t go.</p>)}
  </>);
  if (!look) return now && !no ? wrap(wait) : wrap(<>
    {!now && <p className="type-body">It makes a private repo and uploads what’s saved. Your files don’t go until you save them.</p>}
    {refused}
    {now ? again : <Button variant="outline" disabled={!!busy} onClick={() => void send()}>{doing ? 'Looking at what’s saved…' : 'See what would go'}</Button>}
    {wait}
  </>);
  if ('remote' in look) return look.changed || asked ? wrap(<p role="status" className="type-body">This project is linked to a repo now, so there’s nothing left to do here.</p>) : null;
  if ('missing' in look) return wrap(<><p className="type-body">{look.missing.why} {look.missing.commands.length > 1 ? 'Run these' : 'Run this'}, then look again:</p><CommandBlock commands={look.missing.commands} />{refused}{again}{wait}</>);
  if (!look.head) return wrap(<><p className="type-body">Nothing is saved in Git here yet, so there’s nothing to upload.</p>{refused}{again}{wait}</>);

  const { stops, points, found } = look;
  return wrap(<>
    {look.changed && <Said tone="caution">Something changed after this was shown, so nothing was uploaded. This is how it is now.</Said>}
    {stops.length > 0 && <Stack gap="xs">
      <p className="type-body">What looks like a password or key always stops an upload, in an earlier version too. Your PM can take {stops.length === 1 && !look.moreStops ? 'this' : 'these'} out of what’s saved.</p>
      <Rows label="What stops it" more={look.moreStops} rows={stops.map((s, i) => ({ key: `${i}`, name: s.name, why: [s.why, `commit ${s.commit.slice(0, 7)}`, s.line && `line ${s.line}`, s.n > 1 && `${s.n} places`].filter(Boolean).join(' · ') }))} />
    </Stack>}
    {found.length > 0 && <Stack gap="xs">
      <p className="type-body">{stopped ? stops.length ? 'It has these too. Once what’s above is gone, you can choose to upload with them.' : `Ringmaster found these in what’s saved.${look.lfs ? '' : ' Once what’s below is gone, you can choose to upload with them.'}` : 'Ringmaster found these in what’s saved. “Upload anyway” lets them through now, and in later uploads to this repo.'}</p>
      <Found found={found} />
    </Stack>}
    {points.length > 0 && <Stack gap="xs">
      {look.lfs && <p className="type-body">Git LFS keeps some of these files, and Ringmaster can’t send those to GitHub, so it can’t put this project there. Your PM can do it another way.</p>}
      {(look.tooLarge || !look.lfs) && <p className="type-body">{look.tooLarge ? 'GitHub would refuse this upload: a file in it is over 100 MB. Your PM can take it out of what’s saved.' : `Check ${points.length === 1 && !look.morePoints ? 'this' : 'these'} first. What’s saved goes to GitHub, earlier versions too.`}</p>}
      <Rows label="Check before it goes" more={look.morePoints} rows={points.map((p, i) => ({ key: `${i}`, name: p.name, why: [p.size !== undefined && size(p.size), p.why, p.old && 'in an earlier commit only'].filter(Boolean).join(' · ') }))} />
    </Stack>}
    {!stopped && <>
      <ul className="add-project-list kept" aria-label="The repo">
        <li className="type-body"><span className="name">Account</span><span className={'end ' + small}>{look.account}</span></li>
        {look.made && <li className="type-body"><span className="name">Repo</span><span className={'end ' + small}>{name}</span></li>}
        <li className="type-body"><span className="name">Who can see it</span><span className={'end ' + small}>Private, only you</span></li>
        <li className="type-body"><span className="name">What goes</span><span className={'end ' + small}>{count(look.files, 'file')} and their history</span></li>
      </ul>
      {!look.made && <TextInput label="Repo name" value={name} maxLength={100} autoComplete="off" spellCheck={false} disabled={!!doing} onChange={e => { setTyped(e.target.value.replace(/\s/g, '-')); setNo(null); }} />}
    </>}
    {look.unsaved > 0 && <Said role="status" tone="caution">{count(look.unsaved, 'file')} here {look.unsaved === 1 ? 'isn’t' : 'aren’t'} saved in Git, so {look.unsaved === 1 ? 'it doesn’t' : 'they don’t'} go.</Said>}
    {look.made && !no && <p className="type-body">{look.made.name} was made before, and the upload didn’t finish. This uploads to it.</p>}
    {refused}
    {!stopped && found.length > 0 && <p className="type-body">These go into a private repo. If you ever make it public, anyone could read them.</p>}
    {stopped ? again : <Button variant={now ? 'primary' : 'outline'} disabled={!!busy || !name.trim()} onClick={() => void send(look)}>{doing === 'now' ? 'Uploading…' : found.length ? 'Upload anyway' : look.made ? 'Try again' : 'Put it on GitHub'}</Button>}
    {wait}
  </>);
}
