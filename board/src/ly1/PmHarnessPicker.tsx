// PM harness/model/effort switcher in the PM strip head ("bring your own PM").
import { Button, Popover } from '@levain/ui-react';
import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Effort, Harnesses, PmConfig, PmHarness, PmVitals } from '../../../core/types';
import { closes } from '../windows';

export type OnSwitchPm = (pick: { harness: PmHarness; model?: string; effort?: Effort; restart?: boolean }) => Promise<string>;

const CLAUDE_MODELS = [
  { id: '', label: 'Default' },
  { id: 'opus', label: 'Opus' },
  { id: 'sonnet', label: 'Sonnet' },
] as const;

const GEMINI_MODELS = [
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon' },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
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

export function harnessTag(pm: PmVitals | null, cfg?: PmConfig): string {
  const h = pm?.harness ?? cfg?.harness ?? 'claude';
  return { agy: 'Gemini', claude: 'Claude', codex: 'Codex' }[h];
}

export function PmHarnessPicker({
  pm,
  pmConfig,
  harnesses,
  onSwitch,
}: {
  pm: PmVitals | null;
  pmConfig?: PmConfig;
  harnesses?: Harnesses;
  onSwitch: OnSwitchPm;
}) {
  const effective: PmConfig = pmConfig ?? { harness: pm?.harness ?? 'claude' };
  const [open, setOpen] = useState(false);
  const [harness, setHarness] = useState<PmHarness>(effective.harness);
  const [model, setModel] = useState<string>(effective.model ?? (effective.harness === 'agy' ? 'gemini-4-neon' : ''));
  const [effort, setEffort] = useState<Effort | undefined>(effective.effort);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setHarness(effective.harness);
      setModel(effective.model ?? (effective.harness === 'agy' ? 'gemini-4-neon' : ''));
      setEffort(effective.effort);
      setError('');
    }
  }, [open, effective.harness, effective.model, effective.effort]);

  const isAgy = harness === 'agy';
  const claudeOk = harnesses ? harnesses.claude : true;
  const agyOk = harnesses ? harnesses.agy : true;
  const efforts = harness === 'claude' ? CLAUDE_EFFORTS : GEMINI_EFFORTS;
  const running = Boolean(pm && pm.state !== 'down');
  const tag = harnessTag(pm, pmConfig);
  const pendingDiff = running && pm?.harness && pmConfig?.harness && pm.harness !== pmConfig.harness;

  const pickClaude = (id: string) => {
    setHarness('claude');
    setModel(id);
    setError('');
  };

  const pickGemini = (id: string) => {
    setHarness('agy');
    setModel(id);
    if (effort === 'max') setEffort('xhigh');
    setError('');
  };

  const apply = async (restart: boolean) => {
    setBusy(true);
    setError('');
    try {
      const why = await onSwitch({
        harness,
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
        restart,
      });
      if (why) setError(why);
      else setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover
      label="PM harness"
      open={open}
      onOpenChange={closes('pm-harness', setOpen)}
      placement="bottom"
      align="end"
      sideOffset={6}
      className="w-[17.5rem] p-3"
      data-pm-harness-popover=""
      trigger={({ ref, onClick, ...props }) => (
        <button
          ref={ref}
          type="button"
          data-pm-harness-trigger=""
          aria-label={`PM harness: ${tag}${pendingDiff ? ` (next: ${harnessTag(null, pmConfig)})` : ''}`}
          title={pendingDiff ? `Running ${tag}; next start will use ${harnessTag(null, pmConfig)}` : `PM harness: ${tag} (click to switch)`}
          {...props}
          onClick={e => { e.stopPropagation(); onClick(); }}
          className="type-caption inline-flex cursor-pointer items-center gap-0.5 rounded-[var(--radius-sm)] border border-[var(--color-border-subtle)] bg-[var(--color-surface-raised)] px-1.5 py-0.5 text-[var(--color-text-muted)] transition-colors hover:border-[var(--color-border-default)] hover:text-[var(--color-text-default)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)]"
        >
          <span>{tag}</span>
          <ChevronDown size={11} aria-hidden className="opacity-70" />
        </button>
      )}
    >
      <div className="space-y-3">
        <div className="space-y-2" role="group" aria-label="PM harness and model">
          <div className="type-caption font-medium text-[var(--color-text-muted)]">PM harness</div>
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="type-caption text-[var(--color-text-faint)]">Claude Code</span>
              {!claudeOk && <span className="type-caption text-[var(--color-text-faint)]">not installed</span>}
            </div>
            <div className="flex flex-col gap-0.5">
              {CLAUDE_MODELS.map(m => {
                const selected = harness === 'claude' && model === m.id;
                return (
                  <button
                    key={m.id || 'default'}
                    type="button"
                    disabled={!claudeOk}
                    aria-pressed={selected}
                    data-pm-pick={`claude:${m.id || 'default'}`}
                    onClick={() => pickClaude(m.id)}
                    className={
                      'type-label-sm flex w-full items-center justify-between rounded-[var(--radius-md)] px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)] ' +
                      (!claudeOk
                        ? 'cursor-not-allowed opacity-40'
                        : selected
                          ? 'cursor-pointer bg-[var(--color-state-active)] font-semibold text-[var(--color-text-default)]'
                          : 'cursor-pointer text-[var(--color-text-secondary)] hover:bg-[var(--color-state-hover)] hover:text-[var(--color-text-default)]')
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
            <div className="flex items-center justify-between">
              <span className="type-caption text-[var(--color-text-faint)]">Antigravity (agy)</span>
              {!agyOk && <span className="type-caption text-[var(--color-text-faint)]">not installed</span>}
            </div>
            <div className="flex flex-col gap-0.5">
              {GEMINI_MODELS.map(m => {
                const selected = isAgy && model === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={!agyOk}
                    aria-pressed={selected}
                    data-pm-pick={`agy:${m.id}`}
                    onClick={() => pickGemini(m.id)}
                    className={
                      'type-label-sm flex w-full items-center justify-between rounded-[var(--radius-md)] px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)] ' +
                      (!agyOk
                        ? 'cursor-not-allowed opacity-40'
                        : selected
                          ? 'cursor-pointer bg-[var(--color-state-active)] font-semibold text-[var(--color-text-default)]'
                          : 'cursor-pointer text-[var(--color-text-secondary)] hover:bg-[var(--color-state-hover)] hover:text-[var(--color-text-default)]')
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
            <div className="flex items-center justify-between">
              <span className="type-caption text-[var(--color-text-faint)]">Codex</span>
              {harnesses && !harnesses.codex && <span className="type-caption text-[var(--color-text-faint)]">not installed</span>}
            </div>
            <div className="flex flex-col gap-0.5">
              <button
                type="button"
                data-pm-pick="codex:default"
                aria-pressed={harness === 'codex'}
                disabled={harnesses && !harnesses.codex}
                onClick={() => { setHarness('codex'); setModel(''); setEffort(undefined); setError(''); }}
                className={
                  'type-label-sm flex w-full items-center justify-between rounded-[var(--radius-md)] px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)] ' +
                  (harnesses && !harnesses.codex
                    ? 'cursor-not-allowed opacity-40'
                    : harness === 'codex'
                      ? 'cursor-pointer bg-[var(--color-state-active)] font-semibold text-[var(--color-text-default)]'
                      : 'cursor-pointer text-[var(--color-text-secondary)] hover:bg-[var(--color-state-hover)] hover:text-[var(--color-text-default)]')
                }
              >
                <span>Default</span>
                {harness === 'codex' && <Check size={14} aria-hidden className="shrink-0 text-[var(--color-text-default)]" />}
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-1.5 border-t border-[var(--color-border-subtle)] pt-2.5" role="group" aria-label="Effort">
          <div className="flex items-center justify-between">
            <span className="type-caption font-medium text-[var(--color-text-muted)]">Effort</span>
            {!effort && <span className="type-caption text-[var(--color-text-faint)]">Default</span>}
          </div>
          <div className="flex flex-wrap gap-1">
            {efforts.map(e => {
              const selected = isAgy ? (effort ?? 'medium') === e.id : effort === e.id;
              return (
                <button
                  key={e.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setEffort(selected && !isAgy ? undefined : e.id)}
                  className={
                    'type-caption cursor-pointer rounded-[var(--radius-sm)] border px-2 py-0.5 transition-colors ' +
                    (selected
                      ? 'border-[var(--color-border-strong)] bg-[var(--color-state-active)] font-semibold text-[var(--color-text-default)]'
                      : 'border-[var(--color-border-subtle)] text-[var(--color-text-muted)] hover:bg-[var(--color-state-hover)]')
                  }
                >
                  {e.label}
                </button>
              );
            })}
          </div>
        </div>

        {error && <p className="type-caption text-[var(--color-error-fg)]" role="alert">{error}</p>}

        <div className="flex items-center justify-end gap-1.5 border-t border-[var(--color-border-subtle)] pt-2.5">
          {running ? (
            <>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void apply(false)}>Next start</Button>
              <Button size="sm" disabled={busy} onClick={() => void apply(true)}>Switch &amp; restart</Button>
            </>
          ) : (
            <Button size="sm" disabled={busy} onClick={() => void apply(false)}>Save</Button>
          )}
        </div>
      </div>
    </Popover>
  );
}
