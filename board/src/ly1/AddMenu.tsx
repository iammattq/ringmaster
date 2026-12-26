// The board's + window (T482, D-plustabs; before it T259's menu, D-T259menu): one round button at the bottom-right,
// levain's FabMenu, that opens one panel: Feature · Task · Ask tabs over one box (levain's ChatInput). The designer types
// (images as before), picks a tab and sends: Task queues a card (with its model and effort pick), Ask files a question,
// Feature starts a feature chat as New in the Features list does (T643; T538 had taken it out), then opens it. Each tab keeps its draft (and its images) per project, through a close and a reload, until
// it's sent; switching to a tab whose draft is empty carries what's typed there. The fill is the designer's, passed
// here, not a levain token: dark, the word mark's cream with a dark brown mark; light, a soft blue with black. Open, the
// panel keeps it (levain v0.14.0's openFill, round 4), its contents in light mode's colours (openScheme: the cream is
// light in a dark page).
import { Button, ChatInput, FabMenu, Popover, SegmentedControl, type FabMenuColor, type FabMenuItem } from '@levain/ui-react';
import { Check, ChevronDown } from 'lucide-react';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Effort, Harnesses, PmConfig, PmVitals, Todo, WorkerHarness } from '../../../core/types';
import { IMAGE } from '../api';
import { useDraft } from '../update';
import { ShapeContext } from './shape/context';
import { modelLabel } from './modelLabel';
import { VIEW_NAMES } from './pageTitle';
import { madeBy } from './shape/IdeaChat';
import { StatusIcon } from './status';
import { capCount, capError, fits, ImageField, type Noun } from './TodoDialog';
import { closes } from '../windows';

export const FILL: FabMenuColor = { dark: '#f5e9cf', light: '#dce5f6' };
export const FILL_TEXT: FabMenuColor = { dark: '#2b2418', light: '#000000' };

export type TaskPick = { agent?: 'claude' | 'agy' | 'codex'; model?: string; effort?: Effort };
type HeadlessAgent = 'agy' | 'codex';
const isHeadless = (a?: string): a is HeadlessAgent => a === 'agy' || a === 'codex';

const CLAUDE_MODELS = [
  { id: '', label: 'Default' },
  { id: 'opus', label: 'Opus' },
  { id: 'sonnet', label: 'Sonnet' },
  // the designer's pick only: the CLI and the PM can't set Fable on a card (T562, D-T562fable)
  { id: 'fable', label: 'Fable' },
] as const;

const GEMINI_MODELS = [
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', efforts: ['low', 'medium', 'high', 'xhigh'] as readonly Effort[] },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', efforts: ['low', 'medium', 'high'] as readonly Effort[] },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', efforts: ['low', 'medium', 'high', 'xhigh'] as readonly Effort[] },
] as const;

// Codex members (T645): Astra 6.3 (gpt-6.3-astra), no Max
const CODEX_MODELS = [
  { id: 'gpt-6.3-astra', label: 'Astra 6.3', efforts: ['low', 'medium', 'high', 'xhigh'] as readonly Effort[] },
] as const;

/** The headless agents' sections in the picker: their word, models and default model. */
const HEADLESS: Record<HeadlessAgent, { word: string; models: readonly { id: string; label: string; efforts: readonly Effort[] }[] }> = {
  agy: { word: 'Gemini', models: GEMINI_MODELS },
  codex: { word: 'Codex', models: CODEX_MODELS },
};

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
/** Quiet label for a non-default model / effort pick (T408, T414): "" on a default card, else e.g. "Gemini · Medium",
 *  "Codex · Astra 6.3 · Medium" (T645), "Opus · High", or "Claude". */
export function pickTag(t: Pick<Todo, 'agent' | 'model' | 'effort'>): string {
  const effort = t.effort;
  if (!t.agent && !t.model?.trim() && !effort) return '';
  const modelText = modelLabel(t);
  const effortText = effort ? (EFFORT_LABEL[effort] ?? effort) : '';
  return effortText ? `${modelText} · ${effortText}` : modelText;
}

// Display only. Match the launcher and PoolSettings, including the Codex PM
// fallback. The worker chooses its own model and effort when the card starts.
export function defaultTaskPick(pm?: PmVitals | null, pmConfig?: PmConfig, workerHarness: WorkerHarness = 'pm') {
  const match = (pm?.harness ?? pmConfig?.harness) === 'agy' ? 'agy' : 'claude';
  return { agent: workerHarness === 'pm' ? match : workerHarness } as const;
}

// Match featureDefault in core/pm-config.mjs. A live override never borrows
// a different provider's settings. Omitted flags mean the PM CLI's defaults.
export function defaultFeaturePick(pm?: PmVitals | null, config?: PmConfig) {
  const agent = pm?.harness ?? config?.harness ?? 'claude';
  const same = config?.harness === agent ? config : undefined;
  return { agent, model: pm?.model || same?.model, effort: same?.effort };
}

const geminiReason = 'Gemini is unavailable for features because its read-only access cannot be verified. Choose Claude or Codex.';
const workerName = (agent: TaskPick['agent']) => isHeadless(agent) ? HEADLESS[agent].word : 'Claude';

function parsePickDraft(raw: string): TaskPick {
  if (!raw) return {};
  try {
    const o = JSON.parse(raw);
    if (!o || typeof o !== 'object') return {};
    const out: TaskPick = {};
    if (o.agent === 'agy' || o.agent === 'codex' || o.agent === 'claude') out.agent = o.agent;
    if (typeof o.model === 'string' && o.model.trim()) out.model = o.model.trim();
    if (typeof o.effort === 'string' && EFFORT_SET.has(o.effort)) {
      if (!(isHeadless(out.agent) && o.effort === 'max')) out.effort = o.effort as Effort;
    }
    if (!out.agent && (out.model || out.effort)) out.agent = 'claude';
    return out;
  } catch {
    return {};
  }
}

function serializePickDraft(p: TaskPick): string {
  const out: TaskPick = {};
  if (p.agent === 'agy' || p.agent === 'codex' || p.agent === 'claude') out.agent = p.agent;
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
  featureDefault,
  inherited,
  harnesses,
  onChange,
  menuOpen,
}: {
  id: string;
  pick: TaskPick;
  featureDefault?: TaskPick;
  defaultAgent: NonNullable<TaskPick['agent']>;
  inherited: boolean;
  harnesses?: Harnesses;
  onChange: (next: TaskPick) => void;
  menuOpen: boolean;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!menuOpen) setOpen(false); }, [menuOpen]);

  // a headless agent's pick (Gemini on agy, Codex, T645): always a model of its own, at medium unless picked
  const isAgy = isHeadless(pick.agent);
  const section = isHeadless(pick.agent) ? HEADLESS[pick.agent] : null;
  const activeModel = section ? (pick.model || section.models[0].id) : (pick.model || '');
  const activeHeadless = section ? (section.models.find(m => m.id === activeModel) ?? section.models[0]) : GEMINI_MODELS[0];
  const efforts = isAgy ? GEMINI_EFFORTS : CLAUDE_EFFORTS;
  const pmLabel = featureDefault && 'PM · ' + pickTag(featureDefault) + (featureDefault.model ? '' : ' · Default');
  const label = inherited ? pmLabel || workerName(defaultAgent) + ' · Default' : pickTag(pick);

  const pickClaude = (modelId: string) => {
    if (isAgy && !modelId) { onChange({ agent: 'claude' }); return; }
    const next: TaskPick = { agent: 'claude' };
    if (modelId) next.model = modelId;
    if (pick.effort) next.effort = pick.effort;
    onChange(next);
  };

  const pickHeadless = (agent: HeadlessAgent, model: { id: string; efforts: readonly Effort[] }) => {
    let effort: Effort = 'medium';
    if (pick.effort && model.efforts.includes(pick.effort)) effort = pick.effort;
    else if (isAgy && pick.effort === 'xhigh' && !model.efforts.includes('xhigh')) effort = 'high';
    onChange({ agent, model: model.id, effort });
  };

  const pickEffort = (effort: Effort) => {
    if (isHeadless(pick.agent)) {
      if (!activeHeadless.efforts.includes(effort)) return;
      onChange({ agent: pick.agent, model: featureDefault ? pick.model : activeHeadless.id, effort });
      return;
    }
    const next: TaskPick = { agent: 'claude' };
    if (pick.model) next.model = pick.model;
    if (pick.effort !== effort) next.effort = effort;
    onChange(next);
  };

  return (
    <div data-task-pick="">
      <Popover
        label="Model and effort"
        open={open}
        onOpenChange={closes('model-effort', setOpen)}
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
            data-task-pick-trigger={featureDefault ? undefined : ''}
            data-feature-pick-trigger={featureDefault ? '' : undefined}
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
            <button type="button" className={
              'type-label-sm flex w-full items-center justify-between rounded-[var(--radius-md)] px-2 py-1.5 ' +
              (inherited ? 'bg-[var(--color-state-active)] font-semibold text-[var(--color-text-default)]' : 'hover:bg-[var(--color-state-hover)]')
            }
              aria-pressed={inherited} onClick={() => onChange({})} data-pick-inherit="">
              {pmLabel || 'Project default · ' + workerName(defaultAgent)}
              {inherited && <Check size={14} aria-hidden />}
            </button>
            <div className="space-y-1">
              <div className="type-caption text-[var(--color-text-faint)]">Claude{harnesses?.claude === false && ' · Install Claude Code to use it'}</div>
              <div className="flex flex-col gap-0.5">
                {CLAUDE_MODELS.map(m => {
                  const selected = !inherited && !isAgy && activeModel === m.id;
                  return (
                    <button
                      key={m.id || 'default'}
                      type="button"
                      aria-pressed={selected}
                      data-pick-model={m.id || 'default'}
                      disabled={harnesses?.claude === false}
                      onClick={() => pickClaude(m.id)}
                      className={
                        'type-label-sm flex w-full disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer items-center justify-between rounded-[var(--radius-md)] px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)] ' +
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
            {(Object.keys(HEADLESS) as HeadlessAgent[]).map(agent => (
            <div key={agent} className="space-y-1" data-pick-agent={agent}>
              <div className="type-caption text-[var(--color-text-faint)]">{HEADLESS[agent].word}{featureDefault && agent === 'agy' ? ' · Read-only access unverified' : harnesses?.[agent] === false && ' · Install ' + agent + ' to use it'}</div>
              <div className="flex flex-col gap-0.5">
                {HEADLESS[agent].models.map(m => {
                  const selected = !inherited && pick.agent === agent && activeModel === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={selected}
                      data-pick-model={m.id}
                      disabled={(!!featureDefault && agent === 'agy') || harnesses?.[agent] === false}
                      onClick={() => pickHeadless(agent, m)}
                      className={
                        'type-label-sm flex w-full disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer items-center justify-between rounded-[var(--radius-md)] px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)] ' +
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
            ))}
          </div>
          <div className="space-y-1.5 border-t border-[var(--color-border-subtle)] pt-2.5" role="group" aria-label="Effort">
            <div className="flex items-center justify-between">
              <span className="type-caption font-medium text-[var(--color-text-muted)]">Effort</span>
              {(!isAgy || !!featureDefault) && !pick.effort && <span className="type-caption text-[var(--color-text-faint)]">Default</span>}
            </div>
            <div className="flex flex-wrap gap-1">
              {efforts.map(e => {
                const disabled = (!!featureDefault && pick.agent === 'agy') || isAgy && !activeHeadless.efforts.includes(e.id);
                const selected = (!inherited || !!featureDefault) && !disabled && (isAgy && !featureDefault ? (pick.effort ?? 'medium') === e.id : pick.effort === e.id);
                return (
                  <button
                    key={e.id}
                    type="button"
                    disabled={disabled}
                    aria-pressed={selected}
                    data-pick-effort={e.id}
                    title={disabled ? `Not available on ${activeHeadless.label}` : undefined}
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

/** The + window's tabs (T482, D-plustabs; T538: Task, then Ask; T643: Feature first, the designer's order). Each keeps its draft under the
 *  key its form had (T259): `add-task`, `add-question`, `add-feature`, with `-images` (and Task and Feature's `-pick`). */
export type Tab = 'task' | 'question' | 'feature';
export const TABS: readonly { id: Tab; label: string; draft: string; noun: Noun; verb: string; placeholder: string }[] = [
  { id: 'feature', label: 'Feature', draft: 'add-feature', noun: 'idea', verb: 'Send', placeholder: 'What’s on your mind? Paste a screenshot to attach it.' },
  { id: 'task', label: 'Task', draft: 'add-task', noun: 'task', verb: 'Queue', placeholder: "What's the task? Paste a screenshot to attach it." },
  { id: 'question', label: 'Ask', draft: 'add-question', noun: 'question', verb: 'Ask', placeholder: 'Ask about the work. Paste a screenshot to attach it.' },
];
const isTab = (v: string): v is Tab => TABS.some(t => t.id === v);
/** The tab the window opens on: the one last used, else Task (not the leftmost: T643 kept the rule). */
export const tabOf = (kept: string): Tab => (isTab(kept) ? kept : 'task');

/** The line under the box: where it goes. */
export const ASK_NOTE = `Answered in For you, without acting on it. Past two turns, the thread becomes a feature, Active in ${VIEW_NAMES.idea}.`;
export const NOTE: Record<Tab, string> = {
  question: ASK_NOTE,
  task: 'It goes straight to Queued, for the PM to brief.',
  feature: `It starts a chat with the PM about a possible feature, in ${VIEW_NAMES.idea}.`,
};

/** A tab's draft: its text and images. */
export type Draft = { text: string; images: string[] };
const empty = (d: Draft) => !d.text.trim() && !d.images.length;
/** Switching tabs (T482, the PM's answer): what's typed goes with the designer to a tab whose draft is empty (they typed
 *  first, then picked where it goes); a tab with its own draft shows that one, and what's typed stays where it was. */
export const carries = (from: Draft, to: Draft) => !empty(from) && empty(to);

/** One tab's draft, kept per project through a close and a reload until it's sent. */
function useTabDraft(project: string, key: string) {
  const [text, setText, clearText] = useDraft(project, key);
  const [imagesRaw, setImagesRaw, clearImages] = useDraft(project, key + '-images');
  const images = imagesOf(imagesRaw);
  const setImages = (im: string[]) => setImagesRaw(im.length ? JSON.stringify(im) : '');
  return { text, setText, images, setImages, clear: () => { clearText(); clearImages(); } };
}

const TaskIcon = () => <StatusIcon status="queued" decorative />;

/** The Task tab opened with text in it (T400: a study's New task); `n` tells one press from the next. */
export type Preset = { text: string; n: number };

/**
 * The + window's one panel (T482): the tabs, then one box (levain's ChatInput) with the tab's draft, its images and, on
 * Task and Feature, the model and effort pick; under it, where it goes. Each tab's box stays mounted (hidden and inert off its tab,
 * so a paste goes to the one in view). Sent, the draft goes once it's in (a lost one stays, T173) and the window closes.
 */
function AddPanel({ project, addTask, ask, feature, done, menuOpen, preset, pm, pmConfig, workerHarness, harnesses }: {
  project: string; addTask: Send; ask: Send; feature: Send; done: () => void; menuOpen: boolean; preset?: Preset; pm?: PmVitals | null; pmConfig?: PmConfig; workerHarness?: WorkerHarness; harnesses?: Harnesses
}) {
  const drafts: Record<Tab, ReturnType<typeof useTabDraft>> = {
    task: useTabDraft(project, 'add-task'),
    question: useTabDraft(project, 'add-question'),
    feature: useTabDraft(project, 'add-feature'),
  };
  // the tab last used opens next time
  const [tabRaw, setTabRaw] = useDraft(project, 'add-tab');
  const [asked, setAsked] = useState(false); // opened by the guide's first step: on Feature, and the tab last used stays kept
  const tab: Tab = asked ? 'feature' : tabOf(tabRaw);
  const [pickRaw, setPickRaw, clearPick] = useDraft(project, 'add-task-pick');
  const defaultPick = defaultTaskPick(pm, pmConfig, workerHarness);
  const draftPick = parsePickDraft(pickRaw);
  const inherited = !hasPick(draftPick);
  const pick = inherited ? defaultPick : draftPick;
  const unavailable = pick.agent && harnesses?.[pick.agent] === false
    ? workerName(pick.agent) + ' is unavailable. Install ' + (pick.agent === 'claude' ? 'Claude Code' : pick.agent) + ' or choose another worker.'
    : '';
  const [featureRaw, setFeatureRaw, clearFeature] = useDraft(project, 'add-feature-pick');
  const shape = useContext(ShapeContext), resolved = shape?.state.featureDefault;
  // the first-feature guide's first step (T960): the window opens on Feature, whichever tab was used last; one opened
  // with a study's line (preset) keeps its Task
  const brought = useRef(preset);
  useEffect(() => {
    if (!menuOpen) return;
    setAsked(!!shape?.guideAdd && preset === brought.current);
    brought.current = preset;
  }, [menuOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  // A pulse can switch the live PM before the next full board snapshot.
  const current = defaultFeaturePick(pm, pmConfig);
  const featureDefault = resolved?.agent === current.agent
    ? { ...resolved, model: pm?.model || resolved.model }
    : current;
  const featureDraft = parsePickDraft(featureRaw);
  const followsPm = !hasPick(featureDraft);
  const chosen = followsPm ? featureDefault : featureDraft;
  const featureError = chosen.agent === 'agy' ? geminiReason
    : chosen.agent && harnesses?.[chosen.agent] === false ? workerName(chosen.agent) + ' is unavailable. Choose another model.' : '';
  // what's on screen now, for a lost send's reply (T498)
  const latest = useRef({ drafts, pickRaw, featureRaw });
  latest.current = { drafts, pickRaw, featureRaw };
  // an image on its way, per tab: that tab's send waits for it, and its words don't move until it lands
  const [busy, setBusy] = useState<Record<Tab, boolean>>({ task: false, question: false, feature: false });
  const busyOn = (t: Tab) => (b: boolean) => setBusy(x => (x[t] === b ? x : { ...x, [t]: b }));
  const root = useRef<HTMLDivElement>(null);
  const pointer = useRef(false);
  const focusBox = (t: Tab) => requestAnimationFrame(() => root.current?.querySelector<HTMLTextAreaElement>(`#${TABS.find(x => x.id === t)!.draft}-text`)?.focus());

  // levain's ChatInput sizes its box to its words as they change; one sized while its tab was hidden (display: none,
  // no height to read: a carry, a preset, a draft from before) keeps one line. Shown, it's sized again, as ChatInput
  // does it (up to about five lines). A design-system gap: ChatInput doesn't size itself on being shown.
  useLayoutEffect(() => {
    const box = root.current?.querySelector<HTMLTextAreaElement>(`#${TABS.find(x => x.id === tab)!.draft}-text`);
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${Math.min(box.scrollHeight, 120)}px`;
  }, [tab]);

  const choose = (to: Tab) => {
    if (to === tab) return;
    const from = drafts[tab], into = drafts[to];
    if (!busy[tab] && carries(from, into)) {
      into.setText(from.text); into.setImages(from.images); from.clear();
    }
    setAsked(false); setTabRaw(to);
    // a tap on a tab puts the designer back in the box (they typed, then picked where it goes); the arrows keep the tabs
    if (pointer.current) focusBox(to);
    pointer.current = false;
  };

  // a study's New task (T400): the Task tab, its line added to that tab's draft, once a press
  const given = useRef(0);
  useEffect(() => {
    if (!preset || given.current === preset.n) return;
    given.current = preset.n;
    const d = drafts.task;
    setAsked(false); setTabRaw('task');
    if (!d.text.includes(preset.text)) d.setText(d.text.trim() ? `${d.text.trimEnd()}\n\n${preset.text}` : preset.text);
  }, [preset]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = (t: Tab) => {
    const d = drafts[t];
    const text = d.text.trim();
    if (!text || !fits(text) || busy[t] || (t === 'task' && unavailable) || (t === 'feature' && featureError)) return;
    const images = d.images;
    const sending = t === 'task' ? addTask(text, images, inherited ? undefined : draftPick) : t === 'feature' ? feature(text, images, featureDraft) : ask(text, images);
    // gone at once (T498): a clear on the reply wiped a next draft begun meanwhile, its image too. A lost send (T173)
    // comes back, its pick too unless a new one was made; into a tab with a new draft, its words go above that
    // draft's and its images join them within the cap (what you typed is kept: connection.ts lostLine)
    const lost = d.text.trim(), was = pickRaw;
    d.clear(); if (t === 'task') clearPick();
    if (t === 'feature') {
      clearFeature();
      latest.current.featureRaw = '';
    }
    void sending.then(sent => {
      if (sent) return;
      const now = latest.current, into = now.drafts[t];
      into.setText(into.text.trim() ? `${lost}\n\n${into.text}` : lost);
      const room = IMAGE.most - into.images.length;
      into.setImages([...images.filter(im => !into.images.includes(im)).slice(0, Math.max(0, room)), ...into.images]);
      if (t === 'task' && was && !now.pickRaw) setPickRaw(was);
      if (t === 'feature' && featureRaw && !now.featureRaw) setFeatureRaw(featureRaw);
    });
    done();
  };

  return (
    <div ref={root} className="flex flex-col gap-sm" data-add-panel={tab}
      onKeyDown={e => { if (e.key === 'Escape' && !e.defaultPrevented && root.current?.contains(e.target as Node)) { e.preventDefault(); done(); } }}>
      {/* Escape in the panel closes the window (it has no list to step back to); one in the model popover (a portal,
          its events still bubble here through React) is the popover's */}
      <div onPointerDown={() => { pointer.current = true; }}>
        <SegmentedControl id={`add-tabs-${project}`} aria-label="File it as" size="sm" fullWidth value={tab}
          onChange={v => { if (isTab(v)) choose(v); }} options={TABS.map(t => ({ value: t.id, label: t.label }))} data-add-tabs="" />
      </div>
      {TABS.map(t => {
        const d = drafts[t.id], here = t.id === tab;
        const note = NOTE[t.id];
        const error = capError(d.text, t.noun) || (t.id === 'task' ? unavailable : t.id === 'feature' ? featureError : '');
        return (
          <div key={t.id} className="flex flex-col gap-sm" data-add-form={t.id} hidden={!here} inert={!here || undefined}>
            <ChatInput id={t.draft + '-text'} aria-label={t.label} placeholder={t.placeholder} submitLabel={t.verb} data-add-input=""
              value={d.text} onChange={e => d.setText(e.target.value)} onSubmit={() => submit(t.id)}
              error={error || undefined} helperText={capCount(d.text) || note} />
            <div className="flex flex-wrap items-start justify-between gap-2xs">
              <ImageField images={d.images} onImages={d.setImages} onBusy={busyOn(t.id)} holds={FIELD_HOLDS[t.id]} recordings={t.id === 'task'} />
              {t.id === 'feature' && (
                <ModelEffortPicker id="add-feature-pick" pick={chosen} defaultAgent={featureDefault.agent} featureDefault={featureDefault}
                  inherited={followsPm} harnesses={harnesses} onChange={p => hasPick(p) ? setFeatureRaw(serializePickDraft(p)) : clearFeature()} menuOpen={menuOpen && here} />
              )}
              {t.id === 'task' && (
                <ModelEffortPicker id={t.draft + '-pick'} pick={pick} defaultAgent={defaultPick.agent} inherited={inherited} harnesses={harnesses} onChange={p => hasPick(p) ? setPickRaw(serializePickDraft(p)) : clearPick()} menuOpen={menuOpen} />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
// Feature takes images only, as New's box does
const FIELD_HOLDS: Record<Tab, string> = { task: 'A task', question: 'A question', feature: 'A feature' };

/** The + window (T482, D-plustabs): the round button opens one panel, Feature · Task · Ask over one box. levain's FabMenu
 *  opens on a list (it has no single-panel mode: a design-system gap), so the window is its one item, pressed as the
 *  panel comes up, and that item's back row is hidden (board.css). `project` keys the drafts (another project's board
 *  closes it; its drafts are its own). `preset` (T400) opens it on Task with the text added to its draft. */
export function AddMenu({ project, addTask, ask, preset, pm, pmConfig, workerHarness, harnesses }: { project: string; addTask: Send; ask: Send; preset?: Preset; pm?: PmVitals | null; pmConfig?: PmConfig; workerHarness?: WorkerHarness; harnesses?: Harnesses }) {
  const [open, setOpenRaw] = useState(false);
  // Feature (T643): sent as New's message is (the brainstorm action); the window closes at once, so it's here, mounted
  // all along, that waits for the board to have the feature this send started (IdeaChat's madeBy, T558) and then shows
  // its chat (Features view, it picked; the phone's Chat column). A lost send stops the wait
  const shape = useContext(ShapeContext);
  const [made, setMade] = useState<{ text: string; before: Set<string> } | null>(null);
  useEffect(() => { setOpenRaw(false); setMade(null); }, [project]);
  useEffect(() => {
    if (!made || !shape) return;
    const found = madeBy(made, shape.state.ideas ?? [], shape.state.questions);
    if (!found) return;
    setMade(null);
    shape.pickIdea(found.id);
  }, [made, shape?.state.ideas, shape?.state.questions]); // eslint-disable-line react-hooks/exhaustive-deps
  const feature: Send = (text, images, pick) => {
    if (!shape) return Promise.resolve(false);
    const sent = { text, before: new Set((shape.state.ideas ?? []).map(i => i.id)) };
    setMade(sent);
    return shape.m.brainstorm(text, images, pick).then(went => {
      if (!went) setMade(m => (m === sent ? null : m));
      return went;
    });
  };
  /** Into the panel once it's up: its one row pressed, then the tab's box focused (FabMenu focuses the first control, the tabs). */
  const enter = () => requestAnimationFrame(() => {
    const menu = document.querySelector<HTMLElement>('[data-fab-menu]');
    if (menu?.dataset.open !== 'true') return;
    if (menu.dataset.level === 'list') menu.querySelector<HTMLElement>('[data-fab-item="add"]')?.click();
    requestAnimationFrame(() => {
      const tab = menu.querySelector<HTMLElement>('[data-add-panel]')?.dataset.addPanel;
      const draft = TABS.find(t => t.id === tab)?.draft ?? 'add-task';
      menu.querySelector<HTMLTextAreaElement>(`#${draft}-text`)?.focus();
    });
  });
  const setOpen = (on: boolean) => { setOpenRaw(on); if (on) enter(); };
  useEffect(() => {
    if (!preset) return;
    setOpenRaw(true);
    enter();
  }, [preset]); // eslint-disable-line react-hooks/exhaustive-deps
  // the guide's own button (T960), once a press: not again as this mounts anew, back from Metrics
  const asked = useRef(shape?.addAsked);
  useEffect(() => {
    if (shape?.addAsked === asked.current) return;
    asked.current = shape?.addAsked;
    setOpen(true);
  }, [shape?.addAsked]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = () => setOpen(false);
  const items: FabMenuItem[] = [
    { id: 'add', label: 'Add', icon: TaskIcon, content: <AddPanel key={project} project={project} addTask={addTask} ask={ask} feature={feature} done={done} menuOpen={open} preset={preset} pm={pm} pmConfig={pmConfig} workerHarness={workerHarness} harnesses={harnesses} /> },
  ];
  return <FabMenu items={items} label="Add" glyph="plus" width="28rem" fill={FILL} fillText={FILL_TEXT} openFill openScheme="light" open={open} onOpenChange={closes('add', setOpen)} />;
}

/** A study's line in a new task or brainstorm (T400): named and linked (its address in full, so the PM and members
 *  can open it). */
export function studyText(title: string, url: string, base = typeof location === 'undefined' ? 'http://localhost/' : location.href) {
  let href = url;
  try { href = new URL(url, base).href; } catch {}
  return `From the study “${title}” (${href}): `;
}
