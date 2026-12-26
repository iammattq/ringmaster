// The PM's answer to a board question (T49), as markdown: the little a chat reply uses. Paragraphs, headings, lists,
// fenced code, quotes, tables (T69) and rules; inline code, bold, italics and links. Built as React elements, never as HTML, so
// nothing in the text runs. levain has no markdown block (a gap, reported with T49).
import { createContext, Fragment, useContext, type ReactNode } from 'react';
import type { BoardState } from '../../core/types';
import { opensStudy } from '../../core/board/idea-extras.mjs';
import { blocks, INLINE } from './mdBlocks';

export { firstLine, plainText } from './mdBlocks';

/** The studies that were dropped (T1028: the state's `dropped`, and `previews`, where their pages were): a link to one, in a decision
 *  on record say, is its words alone. A link anywhere else is itself, whatever its address spells. */
export const DroppedStudies = createContext<Pick<BoardState, 'dropped' | 'previews'>>({});
function Link({ href, children }: { href: string; children: ReactNode }) {
  const { dropped, previews } = useContext(DroppedStudies);
  const gone = !!previews?.some(b => href.startsWith(b)) && !!dropped?.some(d => d.startsWith('study:') && opensStudy(href, d.slice(6)));
  return gone ? <span data-dropped-link>{children} (dropped)</span> : <a href={href} target="_blank" rel="noreferrer" className="ref">{children}</a>;
}

/** A line's inline marks as elements: code, bold, italics, links (http, https and mailto only; another's address is said beside its words). */
export function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0, k = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const t = m[0];
    if (m[1]) out.push(<code key={k++} className="md-code">{t.slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={k++}>{inline(t.slice(2, -2))}</strong>);
    else if (m[3]) out.push(<em key={k++}>{inline(t.slice(1, -1))}</em>);
    else {
      const l = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(t)!;
      out.push(/^(https?:|mailto:)/.test(l[2]!) ? <Link key={k++} href={l[2]!}>{inline(l[1]!)}</Link> : <Fragment key={k++}>{l[1]} ({l[2]})</Fragment>);
    }
    at = m.index + t.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const lines = (text: string) => text.split('\n').map((l, i) => <Fragment key={i}>{i > 0 && <br />}{inline(l)}</Fragment>);

/** Markdown, as the board's type; `className` sets another (a run's note: small and muted). */
export const Markdown = ({ text, className = 'type-body' }: { text: string; className?: string }) =>
  <div className={'md ' + className}><MarkdownBlocks text={text} /></div>;

/** Its blocks alone, for a box that styles plain elements itself: levain's Prose (`prose`, T868: real headings, which
 *  Prose sizes). */
export function MarkdownBlocks({ text, prose = false }: { text: string; prose?: boolean }) {
  return (
    <>
      {blocks(text).map((b, i) => {
        switch (b.kind) {
          case 'p': return <p key={i}>{lines(b.text)}</p>;
          case 'quote': return <blockquote key={i}>{lines(b.text)}</blockquote>;
          case 'h': {
            const level = Math.min(6, b.level + 2), H = `h${level}` as 'h3';
            if (prose) return <H key={i}>{inline(b.text)}</H>;
            return <p key={i} className="md-h" role="heading" aria-level={level}>{inline(b.text)}</p>;
          }
          case 'ul': return <ul key={i}>{b.items.map((t, j) => <li key={j}>{inline(t)}</li>)}</ul>;
          case 'ol': return <ol key={i} start={b.start}>{b.items.map((t, j) => <li key={j}>{inline(t)}</li>)}</ol>;
          case 'code': return <pre key={i} className="md-pre"><code>{b.text}</code></pre>;
          case 'table': return (
            // wider than the dialog, it scrolls sideways in its own box (T69)
            <div key={i} className={prose ? 'md-table overflow-x-auto' : 'md-table'} role="region" aria-label="Table" tabIndex={0}>
              <table>
                <thead><tr>{b.head.map((c, j) => <th key={j} style={{ textAlign: b.align[j] ?? undefined }}>{inline(c)}</th>)}</tr></thead>
                <tbody>{b.rows.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j} style={{ textAlign: b.align[j] ?? undefined }}>{inline(c)}</td>)}</tr>)}</tbody>
              </table>
            </div>
          );
          case 'hr': return <hr key={i} />;
        }
      })}
    </>
  );
}
