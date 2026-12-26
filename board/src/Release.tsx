// The release dialog (T87, D-T89): the next version, its kind and count, its features and fixes as two short lists,
// and one green Release that asks first. Pressing Release in its confirm is the designer's go (D319): the board rings
// the PM with a release-go line, and the dialog says "Releasing…" until `ringmaster release tagged` lands, then
// "Released". The tag command is behind a quiet "Show the command". Opened from Release… on the Done column's
// release box (T636: no "Cut" item in Your work; a Cut item left from before opens it too). Beside Release, Keep adding
// (T307, D-T307) holds the version open for more work: it goes back to planned, and the dialog closes. With an eval due
// (T183), it says so under the command.
import { Button, StatusCardDialog } from '@levain/ui-react';
import { motion as motionFor } from '@levain/tokens';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Check, ChevronDown, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { DialogBody } from './dialog';
import { faint, muted } from './items';
import { StatusLabel } from './ly1/status';
import { releasingWords } from '../../core/board/release-words.mjs';
import { ThinkingMark } from './ly1/ThinkingMark';
import type { DeployState, Releases } from '../../core/types';
import type { ReleaseView } from './release-lists';
import { day } from './time';
import { closes } from './windows';

/** Where a release stands for the dialog: waiting on the go, given and being tagged, or tagged. */
export type ReleasePhase = 'ready' | 'releasing' | 'released';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "minor release · 13 features, 2 fixes since v0.3.2" */
export function countLine(v: ReleaseView): string {
  const count = (kind: ReleaseView['groups'][number]['kind']) =>
    v.groups.reduce((sum, g) => sum + (g.kind === kind ? g.lines.length : 0), 0);
  const parts = ([
    ['breaking', 'breaking change', 'breaking changes'],
    ['feature', 'feature', 'features'],
    ['fix', 'fix', 'fixes'],
  ] as const).flatMap(([kind, one, many]) => count(kind) ? [plural(count(kind), one, many)] : []);
  return `${parts.join(', ')}${v.since ? ` since ${v.since}` : ''}`;
}

/** The lists (D-T87layout: layout A, every line whole): each kind under its heading and count, a line wrapping as long
 *  as it needs, its task codes quiet at the right of its first row. */
function Lists({ v }: { v: ReleaseView }) {
  return (
    <div className="space-y-sm">
      {v.groups.map((g, index) => (
        <section key={index} aria-label={g.label} data-release-group={g.kind} className="space-y-3xs">
          <h3 className="type-label flex items-baseline gap-2xs">
            <span className={g.kind === 'breaking' ? 'text-[var(--rm-amber)]' : undefined}>{g.label}</span>
            <span className={'tabular-nums ' + faint}>{g.lines.length}</span>
          </h3>
          <ul className="type-body-sm">
            {g.lines.map((l, i) => (
              <li key={i} data-release-line className="flex items-baseline gap-xs border-b border-[var(--color-border-subtle)] py-3xs last:border-b-0">
                <span className="min-w-0 flex-1">
                  {l.text}
                  {l.plannedFor && <span data-planned-for className={'type-caption block ' + muted}>planned for {l.plannedFor}</span>}
                </span>
                {l.codes.length > 0 && <span className={'type-caption shrink-0 tabular-nums ' + faint}>{l.codes.join(' ')}</span>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** The tag command, folded away: a quiet "Show the command" opens it with its copy button. */
function Command({ command }: { command: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-release-command className="space-y-2xs">
      <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)}
        className={'type-caption inline-flex items-center gap-3xs rounded-[var(--radius-md)] hover:text-[var(--color-text-default)] ' + muted}>
        <ChevronDown size={12} aria-hidden className={'transition-transform ' + (open ? 'rotate-180' : '')} />{open ? 'Hide the command' : 'Show the command'}
      </button>
      {open && (
        <div className="flex items-start gap-2xs">
          <code className="type-code min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap break-words rounded-[var(--radius-md)] bg-[var(--color-surface-section)] px-xs py-2xs">{command}</code>
          <Button size="icon" variant="ghost" Icon={Copy} iconOnly aria-label="Copy the command" onClick={() => void navigator.clipboard?.writeText(command)} />
        </div>
      )}
    </div>
  );
}

/** levain has no success Button (levain-ds GAPS.md): its primary Button in the success tone, by className. */
export const GREEN = 'release-go';

/**
 * The actions under the lists: Release <v> (green) and Keep adding (outline, when `onKeepAdding` is given: T307); Release
 * pressed, an in-dialog confirm in its place ("Release v0.4.0? This tags it." with a green Release and Cancel; Cancel
 * writes nothing); then "Releasing…" and "Released". Keep adding asks nothing: it holds the version open, undone by
 * Release from Releases.
 */
export function ReleaseActions({ v, phase, onRelease, onKeepAdding, deploy, onDeploy }: { v: ReleaseView; phase: ReleasePhase; onRelease: () => Promise<boolean>; onKeepAdding?: () => Promise<boolean>; deploy?: Releases['deploy']; onDeploy?: (version: string, command: string) => Promise<boolean> }) {
  const reduce = useReducedMotion();
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  const confirm = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (asking) confirm.current?.focus(); }, [asking]);
  const go = async () => { setSending(true); const ok = await onRelease(); setSending(false); if (ok) setAsking(false); };
  const hold = async () => { setSending(true); await onKeepAdding!(); setSending(false); };
  const step = phase !== 'ready' ? phase : asking ? 'confirm' : 'ask';
  return (
    <div data-dialog-actions data-release-actions={step} aria-live="polite">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div key={step} initial={{ opacity: 0 }} animate={{ opacity: 1, transition: motionFor('contentIn', reduce) }} exit={{ opacity: 0, transition: motionFor('contentOut', reduce) }}
          className="flex flex-wrap items-center gap-x-sm gap-y-2xs">
          {step === 'ask' && <>
            <Button size="md" variant="primary" className={GREEN} disabled={sending} onClick={() => setAsking(true)}>Release {v.version}</Button>
            {onKeepAdding && <Button size="md" variant="outline" data-keep-adding disabled={sending} onClick={() => void hold()}>Keep adding</Button>}
            <span className={'type-caption ' + faint}>{onKeepAdding ? 'The PM tags it, or keep it open: new work joins it.' : 'The PM tags it.'}</span>
          </>}
          {step === 'confirm' && <>
            <p className="type-body-sm w-full">Release {v.version}? This tags it.</p>
            <Button ref={confirm} size="md" variant="primary" className={GREEN} disabled={sending} onClick={() => void go()}>Release</Button>
            <Button size="md" variant="ghost" disabled={sending} onClick={() => setAsking(false)}>Cancel</Button>
          </>}
          {step === 'releasing' && <p className={'type-body-sm releasing-line'}><ThinkingMark />Releasing {v.version}… {releasingWords(v)}.</p>}
          {step === 'released' && <div className="w-full space-y-xs">
            <p className="type-body-sm inline-flex items-center gap-2xs text-[var(--color-success-fg)]"><Check size={16} aria-hidden />Released {v.version}</p>
            {/* once tagged, its deploy (T170) */}
            <DeployActions version={v.version} deploy={deploy ?? null} onDeploy={onDeploy} />
          </div>}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/** A tagged version's deploy in words (T170): "Deploying…", "Deploy failed: <why>" or "Deployed 25 Nov" (the designer's
 *  local date); null when it was never deployed. A press outranks a failure, a failure an earlier deploy. */
export function deployWords(st: DeployState | undefined): { tone: 'busy' | 'failed' | 'done'; text: string } | null {
  if (st?.deploying) return { tone: 'busy', text: 'Deploying…' };
  if (st?.deployFailed) return { tone: 'failed', text: `Deploy failed: ${st.deployFailed.why}` };
  if (st?.deployedAt) return { tone: 'done', text: `Deployed ${day(st.deployedAt)}` };
  return null;
}

/**
 * A released version's deploy (T170, D-T170deploy): its state ("Deployed 25 Nov", "Deploy failed: <why>"), and on the
 * newest tag of a project with a deploy command a green Deploy (Deploy again once deployed) that asks first: "Deploy
 * v0.11.0? This runs: <command>", Deploy (green) and Cancel. Pressed, it reads "Deploying…" until the PM marks it
 * deployed or failed. Nothing when the project has no deploy command, or an older version was never deployed.
 */
export function DeployActions({ version, deploy, onDeploy }: { version: string; deploy: Releases['deploy']; onDeploy?: (version: string, command: string) => Promise<boolean> }) {
  const reduce = useReducedMotion();
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  const confirm = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (asking) confirm.current?.focus(); }, [asking]);
  if (!deploy) return null;
  const st = deploy.versions[version], words = deployWords(st);
  const mine = deploy.next?.version === version && !!onDeploy;
  if (!mine && !words) return null;
  const go = async () => { setSending(true); const ok = await onDeploy!(version, deploy.next!.command); setSending(false); if (ok) setAsking(false); };
  const step = words?.tone === 'busy' ? 'deploying' : mine && asking ? 'confirm' : 'ask';
  return (
    <div data-deploy={version} data-deploy-step={step} aria-live="polite">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div key={step} initial={{ opacity: 0 }} animate={{ opacity: 1, transition: motionFor('contentIn', reduce) }} exit={{ opacity: 0, transition: motionFor('contentOut', reduce) }}
          className="flex flex-wrap items-center gap-x-sm gap-y-2xs">
          {step === 'deploying' && <p className="type-body-sm releasing-line"><ThinkingMark />Deploying {version}… the PM is running it.</p>}
          {step === 'ask' && <>
            {mine && <Button size="sm" variant="primary" className={GREEN} data-deploy-open onClick={() => setAsking(true)}>{st?.deployedAt ? 'Deploy again' : 'Deploy'}</Button>}
            {words?.tone === 'done' && <span className="type-body-sm inline-flex items-center gap-3xs text-[var(--color-success-fg)]"><Check size={14} aria-hidden />{words.text}</span>}
            {words?.tone === 'failed' && <span data-deploy-failed className="type-body-sm min-w-0 break-words text-[var(--rm-red)]">{words.text}</span>}
          </>}
          {step === 'confirm' && <>
            <div className="w-full min-w-0">
              <p className="type-body-sm">Deploy {version}? This runs:</p>
              {/* one block on its own line: a long command wraps inside it rather than splitting the shading */}
              <code data-deploy-command className="type-code mt-3xs block whitespace-pre-wrap break-all rounded-[var(--radius-md)] bg-[var(--color-surface-section)] px-xs py-2xs">{deploy.next!.command}</code>
            </div>
            <Button ref={confirm} size="sm" variant="primary" className={GREEN} disabled={sending} onClick={() => void go()}>Deploy</Button>
            <Button size="sm" variant="ghost" disabled={sending} onClick={() => setAsking(false)}>Cancel</Button>
          </>}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/** The release dialog: the header, the lists scrolling between it and the actions, which stay on screen. */
export function ReleaseDialog({ id, open, onClose, number, v, phase, onRelease, onKeepAdding, newer = false, onShowNewer, deploy, onDeploy }: {
  id: string; open: boolean; onClose: () => void; number?: string; v: ReleaseView; phase: ReleasePhase
  onRelease: () => Promise<boolean>
  /** Keep adding (T307): the version held open; the dialog closes once it's done. */
  onKeepAdding?: () => Promise<boolean>
  /** More has landed since it opened (the view is frozen while open): Release waits for Show what's new. */
  newer?: boolean; onShowNewer?: () => void
  /** Deploy once released (T170): Releases.deploy, and the press. */
  deploy?: Releases['deploy']; onDeploy?: (version: string, command: string) => Promise<boolean>
}) {
  const label = phase === 'released' ? 'Released' : phase === 'releasing' ? 'Releasing' : 'Release';
  // a Release or a Deploy to press; without one it only says what shipped
  const asks = phase === 'ready' || (phase === 'released' && deploy?.next?.version === v.version && !!onDeploy);
  return (
    <StatusCardDialog id={id} open={open} onClose={closes(asks ? 'release' : 'shipped', onClose)} number={number}
      kind={{ label: <StatusLabel status={phase === 'released' ? 'done' : phase === 'releasing' ? 'active' : 'stack'}>{label}</StatusLabel> }}
      title={`Release ${v.version}`}
      markers={[{ label: v.kind }, { label: plural(v.count, 'change', 'changes') }, ...(v.since ? [{ label: 'since ' + v.since }] : [])]}>
      <DialogBody data-release aria-label={`What ${v.version} ships`}>
        <p className={'type-body-sm ' + muted}>A {v.kind} release: {countLine(v)}.</p>
        <Lists v={v} />
        {v.moved.length > 0 && (
          <p data-release-moved className={'type-body-sm ' + muted}>
            Not landed yet, so moving on to {v.to ?? 'the next version'}: {v.moved.join(', ')}.
          </p>
        )}
        <Command command={v.command} />
        {/* the eval offer (T183), on the Cut item in Your work until T636 */}
        {v.eval && <p data-release-eval className={'type-body-sm ' + muted}>{v.eval}</p>}
        <p data-release-notes className={'type-body-sm ' + muted}>When it's tagged, its notes are saved to knowledge/releases/{v.version}.md and the Done group links there.</p>
      </DialogBody>
      {newer && phase === 'ready' ? (
        <div data-dialog-actions data-release-actions="newer" className="flex flex-wrap items-center gap-x-sm gap-y-2xs">
          <p className="type-body-sm w-full">More has landed for {v.version} since you opened this.</p>
          <Button size="md" variant="outline" onClick={onShowNewer}>Show what's new</Button>
        </div>
      ) : (
        // keyed by its lines: a new view starts the actions over, never mid-confirm
        <ReleaseActions key={v.version + '\n' + v.raw.join('\n')} v={v} phase={phase} onRelease={onRelease} onKeepAdding={onKeepAdding} deploy={deploy} onDeploy={onDeploy} />
      )}
    </StatusCardDialog>
  );
}
