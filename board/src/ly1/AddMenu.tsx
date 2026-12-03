// The board's add menu (T259, D-T259menu): one round button at the bottom-right, levain's FabMenu, that holds Ask, New
// task and Save for later (T406 step 3; before it New task, New idea, New question and New brainstorm) and slides to
// each one's form. It replaces T251's Add task, T23's Add idea and T49's
// Ask dialogs and their New buttons in Ideas. Each form keeps its draft (and its images) as those dialogs did: per
// project, through a close and a reload, until it's sent. The fill is the designer's, passed here, not a levain token:
// dark, the word mark's cream with a dark brown mark; light, a soft blue with black. Open, the panel keeps it (levain
// v0.14.0's openFill, round 4), its list and forms in light mode's colours (openScheme: the cream is light in a dark page).
import { Button, FabMenu, Popover, type FabMenuColor, type FabMenuItem } from '@levain/ui-react';
import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Effort, PmConfig, PmVitals, Todo } from '../../../core/types';
import { useDraft } from '../update';
import { BrainstormIcon, StatusIcon } from './status';
export { BrainstormIcon };
import { fits, TodoFields, type Noun } from './TodoDialog';

export const FILL: FabMenuColor = { dark: '#f5e9cf', light: '#dce5f6' };
export const FILL_TEXT: FabMenuColor = { dark: '#2b2418', light: '#000000' };

export type TaskPick = { agent?: 'claude' | 'agy'; model?: string; effort?: Effort };

const CLAUDE_MODELS = [
  { id: '', label: 'Default' },
  { id: 'opus', label: 'Opus' },
  { id: 'sonnet', label: 'Sonnet' },
] as const;

const GEMINI_MODELS = [
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', efforts: ['low', 'medium', 'high', 'xhigh'] as readonly Effort[] },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', efforts: ['low', 'medium', 'high'] as readonly Effort[] },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', efforts: ['low', 'medium', 'high', 'xhigh'] as readonly Effort[] },
] as const;

const CLAUDE_EFFORTS: readonly { id: Effort; label: string }[] = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'XHigh' },
  { id: 'max', label: 'Max' },
];

const GEMINI_EFFORTS: readonly { id: Effort; label: string }[] = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'XHigh' },
];

const EFFORT_LABEL: Record<Effort, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' };
const EFFORT_SET = new Set<string>(Object.keys(EFFORT_LABEL));
const MODEL_LABEL: Record<string, string> = {
  opus: 'Opus',
  sonnet: 'Sonnet',
  haiku: 'Haiku',
  'gemini-4-neon': 'Gemini',
  'gemini-4-carbon': 'Gemini 4 Carbon',
  'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
};

/** Quiet label for a non-default model / effort pick (T408, T414): "" on a default card, else e.g. "Gemini · Medium", "Opus · High", or "Claude". */
export function pickTag(t: Pick<Todo, 'agent' | 'model' | 'effort'>): string {
  const isAgy = t.agent === 'agy';
  const model = t.model?.trim() || '';
  const effort = t.effort;
  if (!t.agent && !model && !effort) return '';
  const modelText = isAgy
    ? (model ? (MODEL_LABEL[model] ?? model) : 'Gemini')
    : (model ? (MODEL_LABEL[model.toLowerCase()] ?? model) : 'Claude');
  const effortText = effort ? (EFFORT_LABEL[effort] ?? effort) : '';
  return effortText ? `${modelText} · ${effortText}` : modelText;
}

/** Normalize a Claude model string (e.g. "opus", "claude-opus-4-6") to its picker id, or "" for default. */
function normalizeClaudeModel(raw: string): string {
  const s = raw.trim().toLowerCase();
  if (!s) return '';
  if (s === 'opus' || s.includes('opus')) return 'opus';
  if (s === 'sonnet' || s.includes('sonnet')) return 'sonnet';
  if (s === 'haiku' || s.includes('haiku')) return 'haiku';
  return raw.trim();
}

/** Default New task pick derived from the PM's active/configured harness, model, and effort (T414).
 *  Falls back to `{}` (Claude · Default) when PM is Claude default or Codex. */
export function defaultTaskPick(pm?: PmVitals | null, pmConfig?: PmConfig): TaskPick {
  const harness = pm?.harness ?? pmConfig?.harness ?? 'claude';
  if (harness === 'codex') return {};
  const cfgMatches = !pm?.harness || !pmConfig?.harness || pm.harness === pmConfig.harness;
  if (harness === 'agy') {
    const rawModel = (pm?.model || (cfgMatches ? pmConfig?.model : '') || '').trim();
    let model = 'gemini-4-neon';
    let parsedEffort: Effort | undefined;
    if (rawModel) {
      let matched = false;
      for (const gm of GEMINI_MODELS) {
        if (rawModel === gm.id) {
          model = gm.id;
          matched = true;
          break;
        }
        if (rawModel.startsWith(gm.id + '-')) {
          const suffix = rawModel.slice(gm.id.length + 1);
          if (gm.efforts.includes(suffix as Effort)) {
            model = gm.id;
            parsedEffort = suffix as Effort;
            matched = true;
            break;
          }
        }
      }
      if (!matched) model = rawModel;
    }
    const gm = GEMINI_MODELS.find(m => m.id === model);
    const candidateEffort = parsedEffort ?? (cfgMatches ? pmConfig?.effort : undefined);
    const effort: Effort =
      candidateEffort && EFFORT_SET.has(candidateEffort) && candidateEffort !== 'max' && (!gm || gm.efforts.includes(candidateEffort))
        ? candidateEffort
        : 'medium';
    return { agent: 'agy', model, effort };
  }
  const rawModel = ((cfgMatches ? pmConfig?.model : '') || pm?.model || '').trim();
  const model = normalizeClaudeModel(rawModel);
  const candidateEffort = cfgMatches ? pmConfig?.effort : undefined;
  const effort = candidateEffort && EFFORT_SET.has(candidateEffort) ? candidateEffort : undefined;
  const out: TaskPick = {};
  if (model) out.model = model;
  if (effort) out.effort = effort;
  return out;
}

function parsePickDraft(raw: string): TaskPick {
  if (!raw) return {};
  try {
    const o = JSON.parse(raw);
    if (!o || typeof o !== 'object') return {};
    const out: TaskPick = {};
    if (o.agent === 'agy' || o.agent === 'claude') out.agent = o.agent;
    if (typeof o.model === 'string' && o.model.trim()) out.model = o.model.trim();
    if (typeof o.effort === 'string' && EFFORT_SET.has(o.effort)) {
      if (!(out.agent === 'agy' && o.effort === 'max')) out.effort = o.effort as Effort;
    }
    return out;
  } catch {
    return {};
  }
}

function serializePickDraft(p: TaskPick): string {
  const out: TaskPick = {};
  if (p.agent === 'agy' || p.agent === 'claude') out.agent = p.agent;
  if (p.model) out.model = p.model;
  if (p.effort) out.effort = p.effort;
  return JSON.stringify(out);
}

function hasPick(p: TaskPick): boolean {
  return !!(p.agent || p.model || p.effort);
}

/** Compact trigger button + popover for New task's model and effort pick (T408, T414). */
function ModelEffortPicker({
  id,
  pick,
  defaultAgent,
  onChange,
  menuOpen,
}: {
  id: string;
  pick: TaskPick;
  defaultAgent?: 'claude' | 'agy';
  onChange: (next: TaskPick) => void;
  menuOpen: boolean;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!menuOpen) setOpen(false); }, [menuOpen]);

  const isAgy = pick.agent === 'agy';
  const activeModel = isAgy ? (pick.model || 'gemini-4-neon') : (pick.model || '');
  const activeGemini = GEMINI_MODELS.find(m => m.id === activeModel) ?? GEMINI_MODELS[0];
  const efforts = isAgy ? GEMINI_EFFORTS : CLAUDE_EFFORTS;
  const label = (!isAgy && !pick.model && !pick.effort) ? 'Claude · Default' : (pickTag(pick) || 'Claude · Default');

  const pickClaude = (modelId: string) => {
    const explicitClaude = defaultAgent === 'agy';
    if (isAgy && !modelId) { onChange(explicitClaude ? { agent: 'claude' } : {}); return; }
    const next: TaskPick = {};
    if (explicitClaude) next.agent = 'claude';
    if (modelId) next.model = modelId;
    if (pick.effort) next.effort = pick.effort;
    onChange(next);
  };

  const pickGemini = (model: (typeof GEMINI_MODELS)[number]) => {
    let effort: Effort = 'medium';
    if (pick.effort && model.efforts.includes(pick.effort)) effort = pick.effort;
    else if (isAgy && pick.effort === 'xhigh' && !model.efforts.includes('xhigh')) effort = 'high';
    onChange({ agent: 'agy', model: model.id, effort });
  };

  const pickEffort = (effort: Effort) => {
    if (isAgy) {
      if (!activeGemini.efforts.includes(effort)) return;
      onChange({ agent: 'agy', model: activeGemini.id, effort });
      return;
    }
    const next: TaskPick = {};
    if (pick.agent === 'claude') next.agent = 'claude';
    if (pick.model) next.model = pick.model;
    if (pick.effort !== effort) next.effort = effort;
    onChange(next);
  };

  return (
    <div data-task-pick="">
      <Popover
        label="Model and effort"
        open={open}
        onOpenChange={setOpen}
        placement="top"
        align="end"
        sideOffset={6}
        className="w-[17rem] p-3"
        data-task-pick-popover=""
        trigger={({ ref, onClick, ...props }) => (
          <Button
            ref={ref}
            id={id}
            type="button"
            size="sm"
            variant="outline"
            Icon={ChevronDown}
            iconPosition="right"
            data-task-pick-trigger=""
            aria-label={`Model and effort: ${label}`}
            {...props}
            onClick={e => { e.currentTarget.focus(); onClick(); }}
          >
            {label}
          </Button>
        )}
      >
        <div className="space-y-3">
          <div className="space-y-2" role="group" aria-label="Model">
            <div className="type-caption font-medium text-[var(--color-text-muted)]">Model</div>
            <div className="space-y-1">
              <div className="type-caption text-[var(--color-text-faint)]">Claude</div>
              <div className="flex flex-col gap-0.5">
                {CLAUDE_MODELS.map(m => {
                  const selected = !isAgy && activeModel === m.id;
                  return (
                    <button
                      key={m.id || 'default'}
                      type="button"
                      aria-pressed={selected}
                      data-pick-model={m.id || 'default'}
                      onClick={() => pickClaude(m.id)}
                      className={
                        'type-label-sm flex w-full cursor-pointer items-center justify-between rounded-[var(--radius-md)] px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)] ' +
                        (selected
                          ? 'bg-[var(--color-state-active)] font-semibold text-[var(--color-text-default)]'
                          : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-state-hover)] hover:text-[var(--color-text-default)]')
                      }
                    >
                      <span>{m.label}</span>
                      {selected && <Check size={14} aria-hidden className="shrink-0 text-[var(--color-text-default)]" />}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="space-y-1">
              <div className="type-caption text-[var(--color-text-faint)]">Gemini</div>
              <div className="flex flex-col gap-0.5">
                {GEMINI_MODELS.map(m => {
                  const selected = isAgy && activeModel === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={selected}
                      data-pick-model={m.id}
                      onClick={() => pickGemini(m)}
                      className={
                        'type-label-sm flex w-full cursor-pointer items-center justify-between rounded-[var(--radius-md)] px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)] ' +
                        (selected
                          ? 'bg-[var(--color-state-active)] font-semibold text-[var(--color-text-default)]'
                          : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-state-hover)] hover:text-[var(--color-text-default)]')
                      }
                    >
                      <span>{m.label}</span>
                      {selected && <Check size={14} aria-hidden className="shrink-0 text-[var(--color-text-default)]" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          <div className="space-y-1.5 border-t border-[var(--color-border-subtle)] pt-2.5" role="group" aria-label="Effort">
            <div className="flex items-center justify-between">
              <span className="type-caption font-medium text-[var(--color-text-muted)]">Effort</span>
              {!isAgy && !pick.effort && <span className="type-caption text-[var(--color-text-faint)]">Default</span>}
            </div>
            <div className="flex flex-wrap gap-1">
              {efforts.map(e => {
                const disabled = isAgy && !activeGemini.efforts.includes(e.id);
                const selected = !disabled && (isAgy ? (pick.effort ?? 'medium') === e.id : pick.effort === e.id);
                return (
                  <button
                    key={e.id}
                    type="button"
                    disabled={disabled}
                    aria-pressed={selected}
                    data-pick-effort={e.id}
                    title={disabled ? `Not available on ${activeGemini.label}` : undefined}
                    onClick={() => pickEffort(e.id)}
                    className={
                      'type-label-sm h-7 rounded-[var(--radius-md)] px-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)] ' +
                      (disabled
                        ? 'cursor-not-allowed border border-[var(--color-border-subtle)] text-[var(--color-text-disabled)] opacity-50'
                        : selected
                          ? 'cursor-pointer bg-[var(--color-primary)] font-medium text-[var(--color-text-on-primary)]'
                          : 'cursor-pointer border border-[var(--color-border-subtle)] bg-[var(--color-surface-canvas)] text-[var(--color-text-muted)] hover:bg-[var(--color-state-hover)] hover:text-[var(--color-text-default)]')
                    }
                  >
                    {e.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </Popover>
    </div>
  );
}

type Send = (text: string, images: string[], pick?: TaskPick) => Promise<boolean>;
const imagesOf = (raw: string) => { try { const l = JSON.parse(raw || '[]'); return Array.isArray(l) ? (l as string[]) : []; } catch { return []; } };

/** One form: its fields with their draft, a line on where it goes, and its send button. Sent, the draft goes once it's in
 *  (a lost one stays, T173) and the menu closes. */
function Form({ project, id, noun, note, verb, send, done, menuOpen, preset, taken, onText, pm, pmConfig }: { project: string; id: string; noun: Noun; note?: string; verb: string; send: Send; done: () => void; menuOpen: boolean; preset?: Preset; taken?: (n: number) => void; onText?: (text: string) => void; pm?: PmVitals | null; pmConfig?: PmConfig }) {
  const [text, setText, clearText] = useDraft(project, id);
  // the draft as it stands, told to the caller (Ask drops a study's brainstorm mark once its text is gone)
  useEffect(() => { onText?.(text); }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  // a study's New task, New brainstorm or New idea (T400): its line goes into the draft, after what's there, once (the
  // menu keeps which it has given: this form unmounts when it closes)
  useEffect(() => {
    if (!preset || (preset.noun === 'brainstorm' ? 'question' : preset.noun) !== noun) return;
    taken?.(preset.n);
    if (!text.includes(preset.text)) setText(text.trim() ? `${text.trimEnd()}\n\n${preset.text}` : preset.text);
  }, [preset, noun, text, setText, taken]);
  const [imagesRaw, setImagesRaw, clearImages] = useDraft(project, id + '-images');
  const images = imagesOf(imagesRaw);
  const [pickRaw, setPickRaw, clearPick] = useDraft(project, id + '-pick');
  const defaultPick = noun === 'task' ? defaultTaskPick(pm, pmConfig) : {};
  const pick = pickRaw ? parsePickDraft(pickRaw) : defaultPick;
  const [busy, setBusy] = useState(false);
  const ok = !!text.trim() && fits(text) && !busy;
  const submit = () => {
    if (!ok) return;
    const sentPick = noun === 'task' && hasPick(pick) ? pick : undefined;
    void send(text.trim(), images, sentPick).then(sent => { if (sent) { clearText(); clearImages(); if (noun === 'task') clearPick(); } });
    done();
  };
  return (
    <div className="space-y-sm" data-add-form={noun}>
      {note && <p className="type-body-sm text-[var(--color-text-muted)]">{note}</p>}
      <TodoFields noun={noun} id={id + '-text'} text={text} onText={setText} onSubmit={submit}
        images={images} onImages={im => setImagesRaw(im.length ? JSON.stringify(im) : '')} onBusy={setBusy} />
      <div className="flex flex-wrap items-center justify-between gap-2xs" data-dialog-actions>
        <Button size="sm" variant="primary" disabled={!ok} onClick={submit}>{verb}</Button>
        {noun === 'task' && (
          <ModelEffortPicker id={id + '-pick'} pick={pick} defaultAgent={defaultPick.agent} onChange={p => setPickRaw(serializePickDraft(p))} menuOpen={menuOpen} />
        )}
      </div>
    </div>
  );
}

const TaskIcon = () => <StatusIcon status="queued" decorative />;
const IdeaIcon = () => <StatusIcon status="todo" decorative />;
const QuestionIcon = () => <StatusIcon status="ask" decorative />;

/** A form opened with text in it (T400: a study's New task, New brainstorm or New idea); `n` tells one press from the next. */
export type Preset = { noun: 'task' | 'idea' | 'brainstorm'; text: string; n: number };
/** The menu's item for each preset noun. */
const ITEM_OF: Record<Preset['noun'], string> = { task: 'task', idea: 'idea', brainstorm: 'question' };

/** The Ask note: where a thread goes. */
export const ASK_NOTE = 'Answered in Your work, without acting on it. Past two turns, the thread moves to Brainstorms.';

/**
 * Ask's form (T406 step 3): New question's draft (`add-question`), sent as a question. A study's New brainstorm (T400)
 * puts its line in this draft and marks the draft a brainstorm (`add-question-kind`), so that one starts in Brainstorms
 * as it did from New brainstorm.
 */
function AskForm({ project, ask, brainstorm, done, menuOpen, preset, taken }: { project: string; ask: Send; brainstorm: Send; done: () => void; menuOpen: boolean; preset?: Preset; taken?: (n: number) => void }) {
  const [kind, setKind, clearKind] = useDraft(project, 'add-question-kind');
  useEffect(() => { if (preset?.noun === 'brainstorm') setKind('brainstorm'); }, [preset, setKind]);
  const send: Send = (text, images) => (kind === 'brainstorm' ? brainstorm : ask)(text, images).then(ok => { if (ok) clearKind(); return ok; });
  // the mark goes with the study's line: a draft emptied (by hand, or left empty as the menu closes: the draft is what
  // stays) is a plain question again. The preset's line lands before its mark is set, so a fresh preset keeps it
  const dropped = (text: string) => { if (!text.trim() && kind) clearKind(); };
  return <Form project={project} id="add-question" noun="question" note={kind === 'brainstorm' ? 'Starts a brainstorm, in Brainstorms.' : ASK_NOTE} verb="Ask" send={send} done={done} menuOpen={menuOpen} preset={preset} taken={taken} onText={dropped} />;
}

/** The menu. `project` keys the drafts (another project's board closes it; its drafts are its own). `preset` (T400) opens
 *  it on that form with the text added to its draft: levain's FabMenu opens on its list (it has no prop for a level), so
 *  the form's row is pressed once the panel is up. */
export function AddMenu({ project, addTask, addIdea, ask, brainstorm, preset, pm, pmConfig }: { project: string; addTask: Send; addIdea: Send; ask: Send; brainstorm: Send; preset?: Preset; pm?: PmVitals | null; pmConfig?: PmConfig }) {
  const [open, setOpenRaw] = useState(false);
  useEffect(() => { setOpenRaw(false); }, [project]);
  // T406 step 3 (Q602): the menu opens on Ask, its box focused, so a quick ask is one tap; its back arrow shows the list
  // (New task, Save for later). levain's FabMenu opens on its list (no prop for a level), so Ask's row is pressed once
  // the panel is up, as a preset's is
  const setOpen = (on: boolean) => {
    setOpenRaw(on);
    // only from the list: a row already pressed (a quick tap, a preset) keeps its form
    if (on) requestAnimationFrame(() => {
      const menu = document.querySelector<HTMLElement>('[data-fab-menu]');
      if (menu?.dataset.open === 'true' && menu.dataset.level === 'list') menu.querySelector<HTMLElement>('[data-fab-item="question"]')?.click();
    });
  };
  // the last preset a form took: a later open of that form (a draft sent, a new one started) starts without it
  const [given, setGiven] = useState(0);
  const live = preset && preset.n !== given ? preset : undefined;
  useEffect(() => {
    if (!preset) return;
    setOpenRaw(true);
    const f = requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-fab-menu] [data-fab-item="${ITEM_OF[preset.noun]}"]`)?.click());
    return () => cancelAnimationFrame(f);
  }, [preset]);
  const done = () => setOpen(false);
  // T406 step 3 (Q602): Ask (New question and New brainstorm in one: past two turns, a thread moves to Brainstorms), New
  // task, Save for later (New idea's form and draft). A study's New brainstorm (T400) opens Ask with its line, and that
  // one starts as a brainstorm
  const items: FabMenuItem[] = [
    { id: 'question', label: 'Ask', icon: QuestionIcon, content: <AskForm key={project} project={project} ask={ask} brainstorm={brainstorm} done={done} menuOpen={open} preset={live} taken={setGiven} /> },
    { id: 'task', label: 'New task', icon: TaskIcon, content: <Form key={project} project={project} id="add-task" noun="task" note="It goes straight to Queued, for the PM to brief." verb="Queue" send={addTask} done={done} menuOpen={open} preset={live} taken={setGiven} pm={pm} pmConfig={pmConfig} /> },
    { id: 'idea', label: 'Save for later', icon: IdeaIcon, content: <Form key={project} project={project} id="add-todo" noun="idea" note="It waits in Later, under the column." verb="Save" send={addIdea} done={done} menuOpen={open} preset={live} taken={setGiven} /> },
  ];
  return <FabMenu items={items} label="Add" glyph="plus" width="28rem" fill={FILL} fillText={FILL_TEXT} openFill openScheme="light" open={open} onOpenChange={setOpen} />;
}

/** A study's line in a new task, brainstorm or idea (T400): named and linked (its address in full, so the PM and members
 *  can open it). */
export function studyText(title: string, url: string, base = typeof location === 'undefined' ? 'http://localhost/' : location.href) {
  let href = url;
  try { href = new URL(url, base).href; } catch {}
  return `From the study “${title}” (${href}): `;
}
