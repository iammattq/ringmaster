// What the join screens ask of the board (T987, core/board/server.mjs `askingApi`): who asks to join, and an approval or a
// refusal. An approval always needs the designer's key: the board answers 428 with what to sign, and takes it no other way.
import { useEffect, useRef, useState } from 'react';
import type { AskEnd, AskingReply, BoardAction, Sign } from '../../../core/types';
import { withTouch } from '../passkey';

const OUT = 'The board server isn’t answering';
type Reply = { ok?: boolean; error?: string; left?: number; gone?: AskEnd; sign?: Sign } | null;
const post = (to: 'approve' | 'refuse', body: object): Promise<{ status: number; reply: Reply }> =>
  fetch(`/api/computers/${to}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) })
    .then(async r => ({ status: r.status, reply: await r.json() as Reply }), () => ({ status: 0, reply: null }));

/** How an approval went: done, the request over, a wrong code with the tries it leaves, or what to tell the designer. */
export type Went = { ok: true } | { gone: AskEnd } | { left: number } | { error: string };
/** What the key signs, as the server wrote it: the request's screen shows these words, not its own. */
export type Item = { name: string; address: string; key: string; code: string; projects: { name: string }[] };
const itemIn = (sign?: Sign): Item | null => { try { return (JSON.parse(sign!.payload) as { items: Item[] }).items[0] ?? null; } catch { return null; } };

export async function approve(id: string, code: string, projects: string[], signing: (item: Item) => void, wanted: () => boolean): Promise<Went> {
  const ask = { id, code, projects };
  // once the designer left, no key is asked for, and a touch the browser still takes is never sent
  const none = { status: 0, reply: null };
  const send = async (body: object) => {
    if (!wanted()) return none;
    const r = await post('approve', body);
    if (!wanted()) return none;
    const item = r.status === 428 ? itemIn(r.reply?.sign) : null;
    if (item) signing(item);
    return r;
  };
  // the touch signs the server's own text; `ask` is only what goes back with it
  const got = await withTouch(ask as unknown as BoardAction, await send(ask), send);
  if ('error' in got) return got;
  const { reply } = got.r;
  if (reply?.ok) return { ok: true };
  if (reply?.gone) return { gone: reply.gone };
  if (typeof reply?.left === 'number') return { left: reply.left };
  return { error: reply?.error ?? OUT };
}
/** Ends a request that isn't the designer's: how it's over, "refused" only when the board saved it. `error`: what went wrong. */
export const refuse = (id: string): Promise<{ gone?: AskEnd; error?: string }> => post('refuse', { id }).then(({ reply }) =>
  reply?.ok ? { gone: 'refused' } : reply?.gone === 'unsaved' ? { gone: 'unsaved', error: reply.error } : reply?.gone ? { gone: reply.gone } : { error: reply?.error ?? OUT });

export const POLL_MS = 3000;
/** Who asks to join, asked for again every few seconds while Settings is open: a request lasts ten minutes. */
export function useAsking() {
  const [data, setData] = useState<AskingReply | null>(null);
  const [lost, setLost] = useState(false);
  const over = useRef(new Set<string>()); // ended from this page: gone at once, also from a list that was already on its way
  const here = useRef(true), running = useRef<Promise<void> | null>(null);
  const load = () => (running.current ??= fetch('/api/computers/asking', { signal: AbortSignal.timeout(10_000) }).then(r => r.json()).then(
    (r: AskingReply | null) => { const ok = !!r?.ok && Array.isArray(r.asking); if (here.current) { if (ok) setData({ ...r, asking: r.asking.filter(a => !over.current.has(a.id)) }); setLost(!ok); } },
    () => { if (here.current) setLost(true); },
  ).finally(() => { running.current = null; }));
  useEffect(() => {
    here.current = true;
    void load();
    const t = setInterval(() => { if (!document.hidden) void load(); }, POLL_MS);
    return () => { here.current = false; clearInterval(t); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const onOver = (id: string) => { over.current.add(id); setData(d => d && { ...d, asking: d.asking.filter(a => a.id !== id) }); };
  return { data, lost, onOver };
}
