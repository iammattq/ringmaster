// /keys (T803): registers the key that signs the designer's approvals, a USB security key or a phone's passkey, and shows the
// iPhone app's own, which the app sends from its Settings (T1013). The page
// only shows what to save: a key counts once root has written it to /etc/ringmaster/press-keys.json. Below the keys, what
// was approved without one and can still be acted on, for one confirming touch.
import { Button, Checkbox, Notice, TextInput } from '@levain/ui-react';
import { Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { muted } from './items';
import type { BoardAction, KeysShown, OpenApproval, ShownKey } from '../../core/types';
import { codeOf, makeKey, withTouch } from './passkey';
import { useStartup } from './startup/handoff';

const About = ({ k, note }: { k: ShownKey; note: string }) => (
  <span className="flex flex-wrap items-baseline justify-between gap-x-md">
    <span className="type-body">{k.name}</span>
    <span className={'type-body-sm ' + muted}>{k.app ? `iPhone app, for ${k.origin}` : k.origin} · code <span className="type-code">{k.code}</span> · {note}</span>
  </span>
);

const Lead = ({ children }: { children: string }) => <strong className="font-medium text-[var(--color-text-default)]">{children}</strong>;

/** The codes of the keys made on this device in the last hour, as it worked them out itself: kept here, so a reload still
 *  has them, and never taken from the board. */
type Made = { id: string; name: string; code: string; at: number };
const MADE = 'ringmaster-made-keys';
const madeHere = (): Made[] => { try { return (JSON.parse(localStorage.getItem(MADE) ?? '[]') as Made[]).filter(m => Date.now() - m.at < 3_600_000); } catch { return []; } };
const keepMade = (list: Made[]) => { try { localStorage.setItem(MADE, JSON.stringify(list)); } catch { /* shown until the page goes */ } };

// the project the board's link names; none is the server's own. Nothing else of the address goes on: a link's own `save`
// would put a key in the command that nobody ticked
const url = (path: string) => { const name = new URLSearchParams(location.search).get('project'); return path + (name ? `?project=${encodeURIComponent(name)}` : ''); };
const post = (path: string, body: object) => fetch(url(path), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  .then(async r => ({ status: r.status, reply: await r.json() }), () => ({ status: 0, reply: { ok: false, error: 'The board isn’t answering' } }));

/** Confirms the listed approvals with one touch: "" when done, else why not. */
async function confirm(items: string[]): Promise<string> {
  const a: BoardAction = { kind: 'confirm', items };
  const send = (body: object) => post('/api/action', body) as Promise<{ status: number; reply: { ok: boolean; error?: string } }>;
  const got = await withTouch(a, await send(a), send);
  if ('error' in got) return got.error;
  return got.r.reply.ok ? '' : got.r.reply.error ?? 'refused';
}

/** What was approved without a touch: ticked where the record has the designer's own press for it, and no other. */
function Open({ open, done }: { open: OpenApproval[]; done: () => void }) {
  const [flipped, setFlipped] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ticked = open.filter(x => x.pressed !== flipped.includes(x.key));
  const go = async () => {
    setBusy(true); setError('');
    setError(await confirm([...new Set(ticked.map(x => x.key))]));
    setBusy(false); done();
  };
  return (
    <section className="space-y-xs" data-open-approvals>
      <h2 className="type-heading-4">Approved without a touch</h2>
      <p className={'type-body-sm ' + muted}>These can still be acted on. Tick only what you approved, then confirm it with one touch.</p>
      <ul className="space-y-xs">
        {open.map(x => (
          <li key={x.key + x.id} data-open={x.id} className="space-y-2xs [overflow-wrap:anywhere]">
            <Checkbox className="items-start" checked={ticked.includes(x)} disabled={busy} onChange={() => setFlipped(f => (f.includes(x.key) ? f.filter(k => k !== x.key) : [...f, x.key]))} label={(
              <span className="block min-w-0 [overflow-wrap:anywhere]">
                <span className="type-body block">{x.title}</span>
                <span className={'type-body-sm block ' + muted}>{x.id} · “{x.words}”{x.branch ? ` · ${x.branch}` : ''}{x.pressed ? '' : ` · ${x.why}`}</span>
              </span>
            )} />
            {x.commands?.map((c, i) => <pre key={i} className="type-code ml-7 max-h-60 overflow-auto rounded-[var(--radius-md)] bg-[var(--color-surface-section)] px-xs py-2xs whitespace-pre-wrap">{c}</pre>)}
            {x.q && <details className={'type-body-sm pl-7 ' + muted}><summary className="cursor-pointer">The question</summary><p className="whitespace-pre-wrap">{x.q}</p></details>}
          </li>
        ))}
      </ul>
      <Button disabled={busy || !ticked.length} onClick={() => void go()}>{busy ? 'Touch your key' : `Confirm ${ticked.length}`}</Button>
      {error && <p className="type-body-sm text-[var(--color-error-fg)]" role="alert">{error}</p>}
    </section>
  );
}

export function KeysPage() {
  const [shown, setShown] = useState<(KeysShown & { of: string[] }) | null>(null);
  const [name, setName] = useState('');
  const [made, setMade] = useState(madeHere);
  // the waiting keys that go in the command, by code: none until the designer has checked it
  const [save, setSave] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useStartup(true, null);
  const [turn, setTurn] = useState(0);
  const load = () => setTurn(n => n + 1);
  // a key made on the phone shows here without a reload, and one just saved moves up
  useEffect(() => { const t = setInterval(load, 4000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const at = new URL(url('/api/press-keys'), location.href);
    for (const code of save) at.searchParams.append('save', code);
    let late = false; // an answer for the ticks before these
    fetch(at).then(r => r.json()).then(r => { if (!late) setShown({ ...r, of: save }); }, () => { if (!late) setError('The board isn’t answering'); });
    return () => { late = true; };
  }, [turn, save]);
  const add = async () => {
    setBusy(true); setError('');
    const got = await makeKey(name.trim(), [...(shown?.keys ?? []), ...(shown?.waiting ?? [])].filter(k => !k.app && k.origin === location.origin).map(k => k.id));
    if ('error' in got) setError(got.error);
    else {
      const mine = [...made.filter(m => m.id !== got.key.id), { id: got.key.id, name: got.key.name, code: await codeOf(got.key), at: Date.now() }];
      setMade(mine); keepMade(mine);
      const r = (await post('/api/press-keys', got.key)).reply as KeysShown & { ok: boolean; error?: string };
      if (r.ok) { load(); setName(''); } else setError(r.error ?? 'refused');
    }
    setBusy(false);
  };
  return (
    <main className="mx-auto flex h-dvh max-w-2xl flex-col gap-lg overflow-y-auto p-lg" data-keys-page>
      <header className="space-y-2xs">
        <h1 className="type-heading-2">Approval keys</h1>
        <p className={'type-body ' + muted}>A key here signs what you approve on the board: your phone or a USB key. Add a phone at the board’s Tailscale address, a USB key at localhost on the laptop, and the iPhone app’s own key in the app’s Settings.</p>
      </header>
      <ul className={'type-body-sm list-disc space-y-2xs pl-md ' + muted} data-key-advice>
        <li><Lead>Only a phone?</Lead> Approve on the phone, at the Tailscale address. Its passkey won’t sign at localhost.</li>
        <li><Lead>Add a backup:</Lead> a second phone or a USB key.</li>
        <li><Lead>Keep passkeys off the computer that runs the agents.</Lead> Don’t save or sync one to its password manager, its Chrome profile or, on a Mac, iCloud Keychain. Ringmaster can’t tell what kind of key was used.</li>
      </ul>
      {shown?.state === 'bad' && <Notice tone="error">The saved keys can’t be trusted: {shown.why}</Notice>}
      {location.hostname === '127.0.0.1' && <Notice tone="caution">A key can’t be made for 127.0.0.1: open this page at localhost instead.</Notice>}
      <form className="flex flex-wrap items-end gap-xs" onSubmit={e => { e.preventDefault(); if (name.trim() && !busy) void add(); }}>
        <div className="min-w-0 flex-1"><TextInput label="Name" value={name} onChange={e => setName(e.target.value)} placeholder="iPhone or USB key" /></div>
        <Button type="submit" className="h-10" disabled={busy || !name.trim()}>{busy ? 'Touch your key' : 'Add this key'}</Button>
      </form>
      {error && <p className="type-body-sm text-[var(--color-error-fg)]" role="alert">{error}</p>}
      {made.filter(m => !shown?.keys.some(k => k.id === m.id)).map(m => (
        <p key={m.id} className="type-body" data-made={m.name}>{m.name}, made on this device: code <span className="type-code">{m.code}</span></p>
      ))}
      {!!shown?.keys.length && <ul className="space-y-xs">{shown.keys.map(k => <li key={k.id} data-key={k.name}><About k={k} note="saved" /></li>)}</ul>}
      {!!shown?.waiting.length && (
        <section className="space-y-xs">
          <h2 className="type-heading-4">Waiting to be saved</h2>
          <p className={'type-body-sm ' + muted}>Tick a key only when its code is the one shown on the device that made it. Leave out any you didn’t make.</p>
          <ul className="space-y-xs">
            {shown.waiting.map(k => (
              <li key={k.id} data-key={k.name}>
                <Checkbox className="items-start" checked={save.includes(k.code)} onChange={() => setSave(s => (s.includes(k.code) ? s.filter(c => c !== k.code) : [...s, k.code]))} label={<About k={k} note="not saved yet" />} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {/* only the command for the ticks as they are: one asked for before a key was unticked would still save it */}
      {shown?.command && shown.of === save && (
        <section className="space-y-2xs">
          <h2 className="type-heading-4">Save them, on the laptop</h2>
          <p className={'type-body-sm ' + muted}>Do this right after a restart, before any agent runs: run this in a terminal.</p>
          <div className="flex items-start gap-2xs">
            <pre className="type-code min-w-0 flex-1 overflow-x-auto rounded-[var(--radius-md)] bg-[var(--color-surface-section)] px-xs py-2xs" data-save-command>{shown.command}</pre>
            <Button size="icon" variant="ghost" Icon={Copy} iconOnly aria-label="Copy the command" onClick={() => void navigator.clipboard?.writeText(shown.command!)} />
          </div>
        </section>
      )}
      {shown?.openError && <Notice tone="error">What was approved without a touch can’t be read: {shown.openError}</Notice>}
      {!!shown?.open.length && <Open open={shown.open} done={load} />}
    </main>
  );
}
