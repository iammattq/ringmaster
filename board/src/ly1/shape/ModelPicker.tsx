// The model that answers an idea's chat (T900): a small button under the reply box naming it, and a menu of the three,
// each with a line. A pick is kept on the idea and answers from the next reply on; one being written keeps its own.
import { Button, Menu } from '@levain/ui-react';
import { ChevronDown } from 'lucide-react';
import type { BoardQuestion, ChatModel } from '../../../../core/types';
import { modelLabel } from '../modelLabel';
import { answererOf } from '../QuestionThread';

const MODELS: { id: ChatModel; line: string }[] = [
  { id: 'opus', line: 'The usual choice for an idea' },
  { id: 'sonnet', line: 'Quicker, and costs less' },
  { id: 'fable', line: 'The most capable, and costs the most' },
];

/** Whether an idea's chat can change model: not one Codex answers (its session can't move to Claude). */
export const picksModel = (q: BoardQuestion) => !q.featurePick || q.featurePick.agent === 'claude';

/** The model picked for the next reply; "" for a Feature on Claude's own default. */
const modelOf = (q: BoardQuestion) => q.chatModel ?? (q.featurePick ? q.featurePick.model ?? '' : q.brainstorm ? 'opus' : 'sonnet');

export function ModelPicker({ q, onPick }: { q: BoardQuestion; onPick: (model: ChatModel) => void }) {
  const now = modelOf(q), name = q.chatModel ? modelLabel({ model: q.chatModel }) : answererOf(q);
  return (
    <Menu label="Model" value={now} onSelect={v => { if (v !== q.chatModel) onPick(v as ChatModel); }} placement="top" align="end" sideOffset={6} className="chat-models" data-model-menu=""
      items={MODELS.map(x => ({ value: x.id, label: (
        <span className="chat-model">
          <span data-model-name>{modelLabel({ model: x.id })}</span>
          <span className="type-caption" data-model-line>{x.line}</span>
        </span>
      ) }))}
      trigger={p => <Button {...p} size="sm" variant="ghost" aria-label={`Model: ${name}`} data-model-picker>{name}<ChevronDown size={14} aria-hidden /></Button>} />
  );
}
