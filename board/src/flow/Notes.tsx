import { useEffect, useState } from 'react';
import { knowledgeUrl } from '../api';
import { readHeader, splitHeader } from '../../../core/okf.mjs';
import { Markdown } from '../markdown';

export type NotesFile = { state: 'loading' } | { state: 'ready'; text: string } | { state: 'missing' } | { state: 'unreadable'; why: string };
/** A knowledge file's text as the board serves it (/api/knowledge). `get` is the fetch (the tests give their own). */
export async function readNotes(slug: string, get: (url: string) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }> = fetch): Promise<NotesFile> {
  try {
    const res = await get(knowledgeUrl(slug));
    if (res.status === 404) return { state: 'missing' };
    if (!res.ok) return { state: 'unreadable', why: `the board answered ${res.status}` };
    return { state: 'ready', text: await res.text() };
  } catch (e) {
    return { state: 'unreadable', why: e instanceof Error ? e.message : String(e) };
  }
}

/** A knowledge file's frontmatter type and its body, for reading: the frontmatter itself never shows. */
export function notesBody(text: string): { type: string; body: string } {
  const { header, body } = splitHeader(text);
  return header === null ? { type: '', body: text } : { type: readHeader(header).fields.find(f => f.key === 'type')?.value ?? '', body: body.replace(/^\n+/, '') };
}

/** T824: a version's release notes in Prod's panel, from the version's own file. */
export function Notes({ version }: { version: string }) {
  const slug = 'releases/' + version;
  const [got, setGot] = useState<{ slug: string; file: NotesFile }>();
  useEffect(() => {
    let live = true;
    void readNotes(slug).then(file => { if (live) setGot({ slug, file }); });
    return () => { live = false; };
  }, [slug]);
  const file: NotesFile = got?.slug === slug ? got.file : { state: 'loading' };
  return <div className="flow-notes" data-notes={file.state}>
    {file.state === 'ready' ? <>
      {/* the panel's head names the version already */}
      <Markdown text={notesBody(file.text).body.replace(/^\s*# .*\n+/, '')} />
      <a href={knowledgeUrl(slug)} target="_blank" rel="noreferrer">Open the release notes</a>
    </> : <p role="status">{file.state === 'loading' ? 'Reading the release notes…' : file.state === 'missing' ? `${version} has no release notes.` : `The release notes couldn’t be read: ${file.why}.`}</p>}
  </div>;
}
