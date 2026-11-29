// The board's add menu (T259, D-T259menu): one round button at the bottom-right, levain's FabMenu, that holds New
// task, New idea, New question and New brainstorm (T339) and slides to each one's form. It replaces T251's Add task, T23's Add idea and T49's
// Ask dialogs and their New buttons in Ideas. Each form keeps its draft (and its images) as those dialogs did: per
// project, through a close and a reload, until it's sent. The fill is the designer's, passed here, not a levain token:
// dark, the word mark's cream with a dark brown mark; light, a soft blue with black. Open, the panel keeps it (levain
// v0.14.0's openFill, round 4), its list and forms in light mode's colours (openScheme: the cream is light in a dark page).
import { Button, FabMenu, type FabMenuColor, type FabMenuItem } from '@levain/ui-react';
import { useEffect, useState } from 'react';
import { useDraft } from '../update';
import { BrainstormIcon, StatusIcon } from './status';
export { BrainstormIcon };
import { fits, TodoFields, type Noun } from './TodoDialog';

export const FILL: FabMenuColor = { dark: '#f5e9cf', light: '#dce5f6' };
export const FILL_TEXT: FabMenuColor = { dark: '#2b2418', light: '#000000' };

type Send = (text: string, images: string[]) => Promise<boolean>;
const imagesOf = (raw: string) => { try { const l = JSON.parse(raw || '[]'); return Array.isArray(l) ? (l as string[]) : []; } catch { return []; } };

/** One form: its fields with their draft, a line on where it goes, and its send button. Sent, the draft goes once it's in
 *  (a lost one stays, T173) and the menu closes. */
function Form({ project, id, noun, note, verb, send, done }: { project: string; id: string; noun: Noun; note?: string; verb: string; send: Send; done: () => void }) {
  const [text, setText, clearText] = useDraft(project, id);
  const [imagesRaw, setImagesRaw, clearImages] = useDraft(project, id + '-images');
  const images = imagesOf(imagesRaw);
  const [busy, setBusy] = useState(false);
  const ok = !!text.trim() && fits(text) && !busy;
  const submit = () => {
    if (!ok) return;
    void send(text.trim(), images).then(sent => { if (sent) { clearText(); clearImages(); } });
    done();
  };
  return (
    <div className="space-y-sm" data-add-form={noun}>
      {note && <p className="type-body-sm text-[var(--color-text-muted)]">{note}</p>}
      <TodoFields noun={noun} id={id + '-text'} text={text} onText={setText} onSubmit={submit}
        images={images} onImages={im => setImagesRaw(im.length ? JSON.stringify(im) : '')} onBusy={setBusy} />
      <div className="flex flex-wrap gap-3xs" data-dialog-actions>
        <Button size="sm" variant="primary" disabled={!ok} onClick={submit}>{verb}</Button>
      </div>
    </div>
  );
}

const TaskIcon = () => <StatusIcon status="queued" decorative />;
const IdeaIcon = () => <StatusIcon status="todo" decorative />;
const QuestionIcon = () => <StatusIcon status="ask" decorative />;
/** A brainstorm's (T339): the board's status rings have none, so lucide's, at their size. */

/** The menu. `project` keys the drafts (another project's board closes it; its drafts are its own). */
export function AddMenu({ project, addTask, addIdea, ask, brainstorm }: { project: string; addTask: Send; addIdea: Send; ask: Send; brainstorm: Send }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [project]);
  const done = () => setOpen(false);
  const items: FabMenuItem[] = [
    { id: 'task', label: 'New task', icon: TaskIcon, content: <Form key={project} project={project} id="add-task" noun="task" note="It goes straight to Queued, for the PM to brief." verb="Queue" send={addTask} done={done} /> },
    { id: 'idea', label: 'New idea', icon: IdeaIcon, content: <Form key={project} project={project} id="add-todo" noun="idea" verb="Add" send={addIdea} done={done} /> },
    { id: 'question', label: 'New question', icon: QuestionIcon, content: <Form key={project} project={project} id="add-question" noun="question" note="Answered in Your work, without acting on it." verb="Ask" send={ask} done={done} /> },
    { id: 'brainstorm', label: 'New brainstorm', icon: BrainstormIcon, content: <Form key={project} project={project} id="add-brainstorm" noun="brainstorm" note="A thread on the Brainstorms list: keep it going with replies, make ideas and tasks from any answer." verb="Start" send={brainstorm} done={done} /> },
  ];
  return <FabMenu items={items} label="Add" glyph="plus" width="28rem" fill={FILL} fillText={FILL_TEXT} openFill openScheme="light" open={open} onOpenChange={setOpen} />;
}
