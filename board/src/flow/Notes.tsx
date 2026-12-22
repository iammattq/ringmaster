import { useEffect, useState } from 'react';
import { knowledgeUrl } from '../api';
import { conceptBody } from '../ly1/QuestionThread';
import { readConcept, type ConceptFile } from '../ly1/shape/ConceptDialog';
import { Markdown } from '../markdown';

/** T824: a version's release notes in Prod's panel, from the file the kanban's "release notes" link opens. */
export function Notes({ version }: { version: string }) {
  const slug = 'releases/' + version;
  const [got, setGot] = useState<{ slug: string; file: ConceptFile }>();
  useEffect(() => {
    let live = true;
    void readConcept(slug).then(file => { if (live) setGot({ slug, file }); });
    return () => { live = false; };
  }, [slug]);
  const file: ConceptFile = got?.slug === slug ? got.file : { state: 'loading' };
  return <div className="flow-notes" data-notes={file.state}>
    {file.state === 'ready' ? <>
      {/* the panel's head names the version already */}
      <Markdown text={conceptBody(file.text).body.replace(/^\s*# .*\n+/, '')} />
      <a href={knowledgeUrl(slug)} target="_blank" rel="noreferrer">Open the release notes</a>
    </> : <p role="status">{file.state === 'loading' ? 'Reading the release notes…' : file.state === 'missing' ? `${version} has no release notes.` : `The release notes couldn’t be read: ${file.why}.`}</p>}
  </div>;
}
