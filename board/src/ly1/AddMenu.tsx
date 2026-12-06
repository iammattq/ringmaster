// The board's + window (T482, D-plustabs; before it T259's menu, D-T259menu): one round button at the bottom-right,
// levain's FabMenu, that opens one panel: Ask · Task · Idea tabs over one box (levain's ChatInput). The designer types
// (images as before), picks a tab and sends: Ask files a question, Task queues a card (with its model and effort pick),
// Idea saves it to Later. Each tab keeps its draft (and its images) per project, through a close and a reload, until
// it's sent; switching to a tab whose draft is empty carries what's typed there. The fill is the designer's, passed
// here, not a levain token: dark, the word mark's cream with a dark brown mark; light, a soft blue with black. Open, the
// panel keeps it (levain v0.14.0's openFill, round 4), its contents in light mode's colours (openScheme: the cream is
// light in a dark page).
import { Button, ChatInput, FabMenu, Popover, SegmentedControl, type FabMenuColor, type FabMenuItem } from '@levain/ui-react';
import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Effort, PmConfig, PmVitals, Todo } from '../../../core/types';
import { IMAGE } from '../api';
import { useDraft } from '../update';
import { BrainstormIcon, StatusIcon } from './status';
export { BrainstormIcon };
import { capCount, capError, fits, ImageField, type Noun } from './TodoDialog';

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

/** The + window's tabs (T482, D-plustabs): Ask, Task, Idea. Each keeps its draft under the key its form had (T259):
 *  `add-question`, `add-task`, `add-todo`, with `-images` (and Task's `-pick`). */
export type Tab = 'question' | 'task' | 'idea';
export const TABS: readonly { id: Tab; label: string; draft: string; noun: Noun; verb: string; placeholder: string }[] = [
  { id: 'question', label: 'Ask', draft: 'add-question', noun: 'question', verb: 'Ask', placeholder: 'Ask about the work. Paste a screenshot to attach it.' },
  { id: 'task', label: 'Task', draft: 'add-task', noun: 'task', verb: 'Queue', placeholder: "What's the task? Paste a screenshot to attach it." },
  { id: 'idea', label: 'Idea', draft: 'add-todo', noun: 'idea', verb: 'Save', placeholder: "What's the idea? Paste a screenshot to attach it." },
];
const isTab = (v: string): v is Tab => TABS.some(t => t.id === v);

/** The line under the box: where it goes. */
export const ASK_NOTE = 'Answered in Your work, without acting on it. Past two turns, the thread moves to Brainstorms.';
export const NOTE: Record<Tab, string> = { question: ASK_NOTE, task: 'It goes straight to Queued, for the PM to brief.', idea: 'It waits in Later, under the column.' };
const BRAINSTORM_NOTE = 'Starts a brainstorm, in Brainstorms.';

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

/** A form opened with text in it (T400: a study's New task, New brainstorm or New idea); `n` tells one press from the next. */
export type Preset = { noun: 'task' | 'idea' | 'brainstorm'; text: string; n: number };
/** The tab each preset noun opens (a brainstorm is Ask's, marked a brainstorm). */
export const TAB_OF: Record<Preset['noun'], Tab> = { task: 'task', idea: 'idea', brainstorm: 'question' };

/**
 * The + window's one panel (T482): the tabs, then one box (levain's ChatInput) with the tab's draft, its images and, on
 * Task, the model and effort pick; under it, where it goes. Each tab's box stays mounted (hidden and inert off its tab,
 * so a paste goes to the one in view). Ask's draft can be marked a brainstorm by a study's New brainstorm (T400:
 * `add-question-kind`), so that one starts in Brainstorms; the mark goes once its text does. Sent, the draft goes once
 * it's in (a lost one stays, T173) and the window closes.
 */
function AddPanel({ project, addTask, addIdea, ask, brainstorm, done, menuOpen, preset, pm, pmConfig }: {
  project: string; addTask: Send; addIdea: Send; ask: Send; brainstorm: Send; done: () => void; menuOpen: boolean; preset?: Preset; pm?: PmVitals | null; pmConfig?: PmConfig
}) {
  const drafts: Record<Tab, ReturnType<typeof useTabDraft>> = {
    question: useTabDraft(project, 'add-question'),
    task: useTabDraft(project, 'add-task'),
    idea: useTabDraft(project, 'add-todo'),
  };
  // the tab last used opens next time
  const [tabRaw, setTabRaw] = useDraft(project, 'add-tab');
  const tab: Tab = isTab(tabRaw) ? tabRaw : 'question';
  // the brainstorm mark (T400) goes where its text goes: 'brainstorm' on Ask, 'brainstorm:<tab>' while carried elsewhere
  const [kind, setKind, clearKind] = useDraft(project, 'add-question-kind');
  const marked = kind === 'brainstorm';
  const [pickRaw, setPickRaw, clearPick] = useDraft(project, 'add-task-pick');
  const defaultPick = defaultTaskPick(pm, pmConfig);
  const pick = pickRaw ? parsePickDraft(pickRaw) : defaultPick;
  // what's on screen now, for a lost send's reply (T498)
  const latest = useRef({ drafts, pickRaw, kind });
  latest.current = { drafts, pickRaw, kind };
  // an image on its way, per tab: that tab's send waits for it, and its words don't move until it lands
  const [busy, setBusy] = useState<Record<Tab, boolean>>({ question: false, task: false, idea: false });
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
      const at = (t: Tab) => (t === 'question' ? 'brainstorm' : `brainstorm:${t}`);
      if (kind && kind === at(tab)) setKind(at(to));
    }
    setTabRaw(to);
    // a tap on a tab puts the designer back in the box (they typed, then picked where it goes); the arrows keep the tabs
    if (pointer.current) focusBox(to);
    pointer.current = false;
  };

  // a study's New task, New brainstorm or New idea (T400): its tab, its line added to that tab's draft, once a press
  const given = useRef(0);
  useEffect(() => {
    if (!preset || given.current === preset.n) return;
    given.current = preset.n;
    const t = TAB_OF[preset.noun], d = drafts[t];
    setTabRaw(t);
    if (!d.text.includes(preset.text)) d.setText(d.text.trim() ? `${d.text.trimEnd()}\n\n${preset.text}` : preset.text);
    if (preset.noun === 'brainstorm') setKind('brainstorm');
  }, [preset]); // eslint-disable-line react-hooks/exhaustive-deps
  // the mark goes with the study's line: carried, it follows (above); a box emptied by hand, or sent, clears only its own mark
  const typed = (t: Tab, v: string) => { drafts[t].setText(v); if (kind && !v.trim() && kind === (t === 'question' ? 'brainstorm' : `brainstorm:${t}`)) clearKind(); };

  const submit = (t: Tab) => {
    const d = drafts[t];
    const text = d.text.trim();
    if (!text || !fits(text) || busy[t]) return;
    const images = d.images;
    const sending = t === 'task' ? addTask(text, images, hasPick(pick) ? pick : undefined)
      : t === 'idea' ? addIdea(text, images)
      : (marked ? brainstorm : ask)(text, images);
    const mine = t === 'question' ? marked : kind === `brainstorm:${t}`;
    // gone at once (T498): a clear on the reply wiped a next draft begun meanwhile, its image too. A lost send (T173)
    // comes back, its pick and mark too unless new ones were made; into a tab with a new draft, its words go above that
    // draft's and its images join them within the cap (what you typed is kept: connection.ts lostLine)
    const lost = d.text.trim(), was = pickRaw, marks = kind;
    d.clear(); if (t === 'task') clearPick(); if (mine) clearKind();
    void sending.then(sent => {
      if (sent) return;
      const now = latest.current, into = now.drafts[t];
      into.setText(into.text.trim() ? `${lost}\n\n${into.text}` : lost);
      const room = IMAGE.most - into.images.length;
      into.setImages([...images.filter(im => !into.images.includes(im)).slice(0, Math.max(0, room)), ...into.images]);
      if (t === 'task' && was && !now.pickRaw) setPickRaw(was);
      if (mine && !now.kind) setKind(marks);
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
        const note = t.id === 'question' && marked ? BRAINSTORM_NOTE : NOTE[t.id];
        const error = capError(d.text, t.noun);
        return (
          <div key={t.id} className="flex flex-col gap-sm" data-add-form={t.noun} hidden={!here} inert={!here || undefined}>
            <ChatInput id={t.draft + '-text'} aria-label={t.label} placeholder={t.placeholder} submitLabel={t.verb} data-add-input=""
              value={d.text} onChange={e => typed(t.id, e.target.value)} onSubmit={() => submit(t.id)}
              error={error || undefined} helperText={capCount(d.text) || note} />
            <div className="flex flex-wrap items-start justify-between gap-2xs">
              <ImageField images={d.images} onImages={d.setImages} onBusy={busyOn(t.id)} holds={FIELD_HOLDS[t.noun]} recordings={t.noun !== 'question'} />
              {t.id === 'task' && (
                <ModelEffortPicker id={t.draft + '-pick'} pick={pick} defaultAgent={defaultPick.agent} onChange={p => setPickRaw(serializePickDraft(p))} menuOpen={menuOpen} />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
const FIELD_HOLDS: Record<Noun, string> = { question: 'A question', task: 'A task', idea: 'An idea', brainstorm: 'A brainstorm' };

/** The + window (T482, D-plustabs): the round button opens one panel, Ask · Task · Idea over one box. levain's FabMenu
 *  opens on a list (it has no single-panel mode: a design-system gap), so the window is its one item, pressed as the
 *  panel comes up, and that item's back row is hidden (board.css). `project` keys the drafts (another project's board
 *  closes it; its drafts are its own). `preset` (T400) opens it on that tab with the text added to its draft. */
export function AddMenu({ project, addTask, addIdea, ask, brainstorm, preset, pm, pmConfig }: { project: string; addTask: Send; addIdea: Send; ask: Send; brainstorm: Send; preset?: Preset; pm?: PmVitals | null; pmConfig?: PmConfig }) {
  const [open, setOpenRaw] = useState(false);
  useEffect(() => { setOpenRaw(false); }, [project]);
  /** Into the panel once it's up: its one row pressed, then the tab's box focused (FabMenu focuses the first control, the tabs). */
  const enter = () => requestAnimationFrame(() => {
    const menu = document.querySelector<HTMLElement>('[data-fab-menu]');
    if (menu?.dataset.open !== 'true') return;
    if (menu.dataset.level === 'list') menu.querySelector<HTMLElement>('[data-fab-item="add"]')?.click();
    requestAnimationFrame(() => {
      const tab = menu.querySelector<HTMLElement>('[data-add-panel]')?.dataset.addPanel;
      const draft = TABS.find(t => t.id === tab)?.draft ?? 'add-question';
      menu.querySelector<HTMLTextAreaElement>(`#${draft}-text`)?.focus();
    });
  });
  const setOpen = (on: boolean) => { setOpenRaw(on); if (on) enter(); };
  useEffect(() => {
    if (!preset) return;
    setOpenRaw(true);
    enter();
  }, [preset]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = () => setOpen(false);
  const items: FabMenuItem[] = [
    { id: 'add', label: 'Add', icon: TaskIcon, content: <AddPanel key={project} project={project} addTask={addTask} addIdea={addIdea} ask={ask} brainstorm={brainstorm} done={done} menuOpen={open} preset={preset} pm={pm} pmConfig={pmConfig} /> },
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
