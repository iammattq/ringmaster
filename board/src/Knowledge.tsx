// Knowledge (T871, T853's card 14): what is true now, a document for each subject (core/knowledge-docs.mjs, served at
// /api/knowledge-docs). On a computer the documents are cards at the left and the one you open is beside them; on a phone
// it takes the list's place, and the list comes back where it was. The reader is DocView.tsx. The open document and how
// far down it you were are Shape's, so both are there when you come back from Product. Where the project has domains, the
// documents are in a container for each (T948, KnowledgeDomains.tsx); else they are one list.
import { Button, Column, EmptyState, Notice, StatusCard } from '@levain/ui-react';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { DocView, plural, type KnowledgeDoc, type Sending } from './DocView';
import { DomainBox, useOpenDomains, type Domain } from './KnowledgeDomains';
import { Count } from './ly1/columns';
import { ThinkingMark } from './ly1/ThinkingMark';

/** The document whose domain was last opened for it: coming back to the tab doesn't open again one you closed beside it. */
let openedFor: string | null = null;

/** An answer or a merge can change a document while it's open. */
const REREAD_MS = 30_000;

type Doc = KnowledgeDoc & { /** the key of its domain, from its own header; "" for none */ domain?: string };
/** `domains`: the project's own (its knowledge/domains.json), in their order; none when it has no such list. */
type Read = { documents: Doc[]; domains?: Domain[] };

/** The project's documents by subject; throws when the board can't give them. */
async function readDocs(project: string): Promise<Read> {
  const res = await fetch(`/api/knowledge-docs?project=${encodeURIComponent(project)}`);
  if (!res.ok) throw new Error(`the board answered ${res.status}`);
  return (await res.json()) as Read;
}

export function Knowledge({ project, phone, doc, onDoc, at, rule, onRule, sending }: {
  project: string; phone: boolean
  /** the open document, by its slug */ doc: string | null; onDoc: (slug: string | null) => void
  /** how far down the open document you are */ at: RefObject<number>
  /** the rule a link asked for (T874), until the reader has gone to it: `onRule` */ rule: string | null; onRule: () => void
  /** what is sent from its rules */ sending: Sending
}) {
  const [got, setGot] = useState<Read | null>(null), docs = got?.documents, domains = got?.domains ?? [];
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true, had = false;
    setFailed(false);
    // read again as you come back to the window and every REREAD_MS in view; a miss then keeps the documents you have
    const read = () => readDocs(project).then(got => { if (!live) return; had = true; setGot(got); setFailed(false); }, () => { if (live && !had) setFailed(true); });
    const again = () => { if (document.visibilityState === 'visible') void read(); };
    void read();
    const timer = setInterval(again, REREAD_MS);
    document.addEventListener('visibilitychange', again);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', again); };
  }, [project, tries]);

  // opened by a press here, not there already as you came back: only then it fades in and takes the focus
  const [pressed, setPressed] = useState(false);
  const shown = docs?.find(d => d.slug === doc);
  const boxes = useOpenDomains(project), inside = domains.find(d => d.key === shown?.domain)?.key;
  const list = useRef<HTMLDivElement>(null), listAt = useRef(0), was = useRef<{ slug: string; domain?: string } | null>(null);
  const open = (slug: string) => { if (slug === doc) return; listAt.current = window.scrollY; setPressed(true); onDoc(slug); };
  useLayoutEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }); }, []);
  // the open document's domain is open too, however it was opened (a link, say); you can close it again beside the reader
  const loaded = !!docs, showing = shown ? `${project}/${shown.slug}` : null;
  useEffect(() => {
    if (!loaded) return;
    if (inside && openedFor !== showing) boxes.show(inside);
    openedFor = showing;
  }, [loaded, showing, inside]); // eslint-disable-line react-hooks/exhaustive-deps
  // closing gives the focus back to the card it came from (its domain's head, when that is closed), and the phone's list its place
  useLayoutEffect(() => {
    const from = was.current;
    was.current = shown ? { slug: shown.slug, domain: shown.domain } : null;
    if (!from || shown) return;
    const all = [...list.current?.querySelectorAll<HTMLElement>('[data-doc-row], [data-domain]') ?? []];
    const row = all.find(r => r.dataset.docRow === from.slug), box = all.find(r => r.dataset.domain && r.dataset.domain === from.domain);
    (row?.querySelector<HTMLElement>('[data-opens]') ?? box?.querySelector<HTMLElement>('[data-domain-head]'))?.focus({ preventScroll: true });
    if (phone) window.scrollTo({ top: listAt.current, behavior: 'instant' });
  }, [shown?.slug]); // eslint-disable-line react-hooks/exhaustive-deps

  if (failed) return (
    <div data-knowledge="failed"><Notice tone="error" action={<Button size="xs" variant="ghost" onClick={() => setTries(n => n + 1)}>Try again</Button>}>The documents couldn’t be read.</Notice></div>
  );
  if (!docs) return <p data-knowledge="loading" role="status" className="type-body-sm m-0 flex items-center gap-xs text-[var(--color-text-muted)]"><ThinkingMark />Reading the documents…</p>;
  if (!docs.length) return (
    <div data-knowledge="empty"><EmptyState minHeight={160} message="No documents yet. Each one will say how a part of this project works today, in plain rules." /></div>
  );

  const reader = shown && <DocView key={shown.slug} doc={shown} phone={phone} pressed={pressed} at={at} project={project} rule={rule} onRule={onRule} sending={sending} onClose={() => onDoc(null)} />;
  if (phone && reader) return <div data-knowledge="reader">{reader}</div>;
  const rows = (of: Doc[]) => (
    <ul className="rm-docs-list">
      {of.map(d => (
        // `aria-current` is on the row: levain's card has no current state (GAPS.md), as on the Ideas list
        <li key={d.slug} data-doc-row={d.slug} aria-current={d === shown ? 'true' : undefined} className="rm-idea">
          <StatusCard id={'doc-' + d.slug} onOpen={() => open(d.slug)} className="rm-idea-card" title={<span className="font-medium">{d.subject}</span>}
            caption={d.error ? 'This one can’t be read' : d.draft ? 'A draft, not in force yet' : undefined}
            markers={d.error ? undefined : [{ label: plural(d.rules.length, 'rule') }, ...(d.open.length ? [{ label: plural(d.open.length, 'open question') }] : [])]} />
        </li>
      ))}
    </ul>
  );
  // a document whose domain isn't one of the project's is never hidden: it is under them, on its own
  const loose = docs.filter(d => !domains.some(x => x.key === d.domain));
  const cards = domains.length ? (
    <section ref={list} aria-label="Documents" className="rm-domains">
      {domains.map(x => { const of = docs.filter(d => d.domain === x.key); return <DomainBox key={x.key} domain={x} n={of.length} open={boxes.open.includes(x.key)} onToggle={() => boxes.toggle(x.key)}>{rows(of)}</DomainBox>; })}
      {loose.length > 0 && rows(loose)}
    </section>
  ) : (
    <Column className="column" title="Documents" count={<Count n={docs.length} />} density="compact" scroll={!phone}>
      <div ref={list}>{rows(docs)}</div>
    </Column>
  );
  if (phone) return <div data-knowledge="list">{cards}</div>;
  return (
    <div data-knowledge="list" className="rm-docs">
      <div className="rm-pane min-w-0" data-pane="documents">{cards}</div>
      {reader || (
        <div className="grid place-items-center">
          <div className="flex max-w-md flex-col gap-sm px-md pb-[12vh] text-center">
            <h2 className="rm-docs-about">What’s true now</h2>
            <p className="type-body-sm m-0 text-[var(--color-text-muted)]">Each document says how one part of {project} works today, in plain rules. Open one to read it.</p>
          </div>
        </div>
      )}
    </div>
  );
}
