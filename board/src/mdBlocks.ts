// Markdown's blocks, for the answer to a board question (T49): the parsing half of markdown.tsx, kept free of React
// so the harness tests reach it.
export type Block =
  | { kind: 'p' | 'quote'; text: string }
  | { kind: 'h'; level: number; text: string }
  | { kind: 'ul' | 'ol'; items: string[] }
  | { kind: 'code'; text: string }
  | { kind: 'table'; head: string[]; align: Align[]; rows: string[][] }
  | { kind: 'hr' };
export type Align = 'left' | 'center' | 'right' | null;

const LIST = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/;
/** A table's delimiter row: `|---|:---:|`, its pipes at the ends optional. */
const DELIM = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** A table row's cells: its outer pipes dropped, split on the pipes between (an escaped `\|` stays in its cell). */
export function cells(line: string): string[] {
  const t = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return t.split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
}
/** A table starts at line i: a row with a pipe, then a delimiter row with as many columns. */
const tableAt = (lines: string[], i: number) => {
  const head = lines[i], delim = lines[i + 1];
  return !!head && head.includes('|') && !!delim && DELIM.test(delim) && delim.includes('-') && cells(head).length === cells(delim).length;
};

/** The text's blocks, in order. */
export function blocks(src: string): Block[] {
  const out: Block[] = [];
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) { i++; continue; }
    const fence = /^\s*(```|~~~)/.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith(fence[1]!)) body.push(lines[i++]!);
      i++;
      out.push({ kind: 'code', text: body.join('\n') });
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { out.push({ kind: 'h', level: h[1]!.length, text: h[2]!.replace(/\s+#+\s*$/, '') }); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push({ kind: 'hr' }); i++; continue; }
    if (tableAt(lines, i)) {
      const head = cells(line), n = head.length;
      const align = cells(lines[i + 1]!).map(c => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null) as Align);
      const rows: string[][] = [];
      i += 2;
      // a row is any line with a pipe, padded or cut to the head's columns
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes('|')) {
        const r = cells(lines[i++]!);
        rows.push(Array.from({ length: n }, (_, k) => r[k] ?? ''));
      }
      out.push({ kind: 'table', head, align, rows });
      continue;
    }
    const li = LIST.exec(line);
    if (li) {
      const kind = li[1] ? 'ul' : 'ol', items: string[] = [];
      while (i < lines.length) {
        const m = LIST.exec(lines[i]!);
        if (m && (m[1] ? 'ul' : 'ol') === kind) { items.push(m[3]!); i++; continue; }
        // a wrapped line of the item before it
        if (lines[i]!.trim() && /^\s{2,}/.test(lines[i]!) && items.length) { items[items.length - 1] += ' ' + lines[i]!.trim(); i++; continue; }
        break;
      }
      out.push({ kind, items });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i]!)) body.push(lines[i++]!.replace(/^\s*>\s?/, ''));
      out.push({ kind: 'quote', text: body.join('\n') });
      continue;
    }
    const body: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !(body.length && tableAt(lines, i)) && !LIST.exec(lines[i]!) && !/^(#{1,6})\s/.test(lines[i]!) && !/^\s*(```|~~~|>)/.test(lines[i]!)) body.push(lines[i++]!);
    out.push({ kind: 'p', text: body.join('\n') });
  }
  return out;
}

/** The answer's first line as plain words, for a card's supporting line: its first block, marks dropped. */
export function firstLine(src: string): string {
  const b = blocks(src)[0];
  if (!b || b.kind === 'hr') return '';
  const text = 'items' in b ? b.items[0] ?? '' : 'head' in b ? b.head.join(' · ') : b.text;
  return (text.split('\n')[0] ?? '').replace(/[`*]|\[([^\]]+)\]\([^)]*\)/g, (_: string, l?: string) => l ?? '').trim();
}

