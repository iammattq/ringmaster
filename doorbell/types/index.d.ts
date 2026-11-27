// What the doorbell keeps in $.state (T146): the module state that must outlive a hot reload. The PM runs the doorbell
// from a folder `ringmaster sync` refreshes, so Claude Code reloads the mod on a new release: `register` and
// `session.start` run again in a fresh environment and module variables start over, while $.state stays for the
// session. Each part writes its own key through as it changes and reads it back at session.start.

/** A board question waiting to ring (T49): its id and text, its images' absolute paths (T80), how many times it has
 *  rung, and, for a re-ring, the time (ms) before which it waits. */
export type BoardQuestion = { id: string; text: string; images?: string[]; tries: number; due?: number }

/** A restart from the board under way (restart.ts). */
export type RestartRun = {
  at: string; atMs: number; step: 'asked' | 'waiting' | 'handoff' | 'restarting' | 'done' | 'stopped'
  waitAt: number; handoffAt: number; clearAt: number; turn: 'pending' | 'running' | 'over' | null; beat: number
}

/** A turn start's snapshot (compact.tsx): the board's file as read (team-status.json, parsed: core/types' Work, the
 *  fields the compaction reads; the contract can't import it), the tags folder's mtime. */
export type CompactSnap = { work: { updated?: string; people: { who: string; now?: string; next?: string[] }[]; done?: string[] } | null; tags: number; at: number }

declare module 'claude-code' {
  interface PluginState {
    'ringmaster-doorbell': {
      restart: { run: RestartRun | null; inTurn: boolean }
      restartCheck: { at: string }
      compact: { start: CompactSnap | null; heard: boolean; seq: number; running: boolean; floor?: number | null; measuring?: boolean; startTokens?: number | null }
      ask: { armed: boolean; active: boolean; boardArmed: BoardQuestion | null; board: BoardQuestion | null; asks: BoardQuestion[]; said?: string | null; retopic?: boolean }
      routine: { failing: boolean }
    }
  }
}
