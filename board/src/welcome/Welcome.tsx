// The welcome screen (T955; T952's study, `no-projects`): a Ringmaster with no projects says it works and what comes next.
// The board opens in its place by itself once the first project is there (api.ts asks again every few seconds).
import { CommandBlock } from '@levain/ui-react';
import type { ReactNode } from 'react';
import type { Hello } from '../../../core/types';
import { Logo } from '../ly1/faces';
import { StatusIcon } from '../ly1/status';
import { Wordmark } from '../ly1/Wordmark';
import './welcome.css';

const WORD = { done: 'Done', todo: 'To do', blocked: 'Trying again' };
const Step = ({ mark, title, line }: { mark: keyof typeof WORD; title: string; line?: ReactNode }) => (
  <li className="welcome-step" data-mark={mark}><StatusIcon status={mark} label={WORD[mark]} /><span>{title}{line && <small>{line}</small>}</span></li>
);

/** `lost`: the server stopped answering since. `unopened`: it answers, but the first project's board doesn't open, and why. */
export function Welcome({ hello: { computer, release }, lost, unopened }: { hello: Hello; lost: boolean; unopened: string | null }) {
  const stuck = !lost && !!unopened;
  return (
    <div className="welcome">
      <header><Logo /><Wordmark /></header>
      <main>
        <h1>Ringmaster is ready for a project</h1>
        <p className="lead">{stuck ? `Your project is on ${computer}. Its board opens here by itself once it can.`
          : `It’s running on ${computer} with no projects yet. Add a folder that’s on ${computer} to begin.`}</p>
        <ol className="welcome-steps">
          {lost ? <Step mark="blocked" title={`${computer} isn’t answering`} line="Trying again every few seconds" />
            : <Step mark="done" title={`Connected to ${computer}`} line={release && `Ringmaster ${release}`} />}
          {stuck ? <Step mark="blocked" title="The project’s board won’t open yet" line={`${unopened}. Trying again every few seconds`} />
            : <Step mark="todo" title="Add a project" />}
          <Step mark="todo" title="Start the PM" line="It plans the work and runs the team" />
          <Step mark="todo" title="Build your first feature" />
        </ol>
        {/* how to add one; adding it from here (T959) puts its button in this place */}
        {!stuck && <section className="welcome-add">
          <p>To add a project, run this in its folder on {computer}:</p>
          <CommandBlock commands={['ringmaster init']} />
          <p>Its board opens here by itself.</p>
        </section>}
      </main>
    </div>
  );
}
