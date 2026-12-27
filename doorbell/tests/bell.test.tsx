import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import { reload } from './reload'

// The doorbell: each line the board appends to bell.jsonl wakes the PM once, as a prompt of its own.
const PROJECT = '/p/proj'
const DATA = PROJECT + '/.ringmaster/'
const BELL = DATA + 'bell.jsonl'
const OFFSET = '/state/bell-offset.json'
const at = Date.parse('2026-11-22T12:00:00Z')
const enc = new TextEncoder(), dec = new TextDecoder()

function world(on: On, opts: { bell?: string; offset?: number; pm?: boolean; hold?: boolean } = {}) {
  const files: Record<string, string> = { [PROJECT + '/.ringmaster/config.json']: JSON.stringify({ name: 'proj' }) }
  if (opts.bell !== undefined) files[BELL] = opts.bell
  if (opts.offset !== undefined) files[OFFSET] = JSON.stringify({ offset: opts.offset })
  const out = { prompts: [] as string[], release: [] as (() => void)[], logs: 0, /** 'reject' or 'drop' refuses a prompt; a path fails its writes. */ fail: '' }
  on('fs.read', async (_$, e) => {
    // the live folder's note of its release (T146), wherever the test's plugin root is
    if (e.path.endsWith('/.release') && '*/.release' in files) return { value: files['*/.release']! }
    if (!(e.path in files)) throw new Error('ENOENT ' + e.path)
    const o = e as { offset?: number; length?: number }
    if (o?.offset === undefined && o?.length === undefined) return { value: files[e.path]! }
    const b = enc.encode(files[e.path]!), from = o.offset ?? 0
    return { value: dec.decode(b.slice(from, o.length === undefined ? undefined : from + o.length)) }
  })
  on('fs.write', async (_$, e) => { if (out.fail === e.path) throw new Error('ENOSPC'); files[e.path] = e.text; return { value: undefined } })
  on('fs.stat', async (_$, e) => {
    if (!(e.path in files)) throw new Error('ENOENT ' + e.path)
    return { value: { kind: 'file', size: enc.encode(files[e.path]!).length, mtimeMs: at, isLink: false } }
  })
  on('ui.log', (async () => { out.logs++; return { value: undefined } }) as never)
  on('session.cwd', async () => ({ value: PROJECT }) as never)
  on('session.start', (async (_$: unknown, e: unknown) => e) as never)
  // the PM's prompt: delivered at once while the session is idle, or held (a turn running) until released
  on('prompt.submit', (async (_$: unknown, e: { text: string }) => {
    if (out.fail === 'reject') throw new Error('refused')
    if (out.fail === 'drop') return { drop: 'a Stop stands' }
    out.prompts.push(e.text)
    if (opts.hold) await new Promise<void>(r => out.release.push(r))
    return { text: e.text }
  }) as never)
  mock.env(on, { RINGMASTER_PM: opts.pm === false ? '0' : '1', RINGMASTER_PROJECT: PROJECT, RINGMASTER_STATE: '/state', HOME: '/home/x' })
  const clock = mock.clock(on, { now: at })
  mock.store(on)
  const append = (...lines: object[]) => { files[BELL] = (files[BELL] ?? '') + lines.map(l => JSON.stringify(l) + '\n').join('') }
  const tick = async (n = 1) => { for (let i = 0; i < n; i++) { await clock.advance(1000); await clock.settle() } }
  return { files, out, clock, append, tick }
}
const start = async ($: any) => { await $.session.start({ source: 'startup', sessionId: 's1', cwd: PROJECT } as never) }
const ans = (id: string, text: string) => ({ at: '2026-11-22T12:00:01Z', kind: 'answer', id, text })

describe('doorbell', () => {
  test('study Good rings once within a poll and across reloads, keeping notes and images', async ($, on) => {
    const w = world(on, { bell: '' })
    const study = { study: true, link: 'https://preview/tray/', title: 'Compact tray' }
    w.files[DATA + 'decisions.json'] = JSON.stringify({ look: [{ ...study, id: 'L1' }, { ...study, id: 'L2' }] })
    await start($)
    await w.tick()
    const good = { ...ans('L1', 'Good'), images: ['/p/shot.png'] }
    w.append(good, good)
    await w.tick()
    expect(w.out.prompts[0]!.split('ask once').length).toBe(2)
    expect(w.out.prompts[0]).toContain('Images: /p/shot.png')
    await reload($)
    w.append(good)
    await w.tick(2)
    expect(w.out.prompts.length).toBe(1)
    w.append(ans('L2', 'Good: save this as an idea'))
    await w.tick()
    expect(w.out.prompts[1]).toContain('Good: save this as an idea')
    expect(w.out.prompts[1]).toContain('Honor an explicit next step')
    expect(w.out.prompts[1]).toContain('ringmaster ask (no branch)')
    expect(w.out.prompts[1]).toContain('ringmaster answer L2')
  })

  test('study Needs work and paired Good keep their usual instructions', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files[DATA + 'decisions.json'] = JSON.stringify({ look: [{ id: 'L1', study: true }, { id: 'L2', study: true, for: 'D2' }] })
    await start($)
    await w.tick()
    w.append(ans('L1', 'Needs work: widen it'), ans('L2', 'Good'), ans('D2', 'Wider'))
    await w.tick()
    expect(w.out.prompts[0]).toContain('"Needs work: widen it". Act on it, then clear')
    expect(w.out.prompts[0]).toContain('"Good". Act on it, then clear')
    expect(w.out.prompts[0]).toContain('answered D2')
  })

  test('session.start again (a hot reload, T146) is a resume: each line still rings once, /ask registered again by name, the running version rewritten', async ($, on) => {
    const w = world(on, { bell: '' })
    const commands: string[] = []
    on('command.register', (async (_$: unknown, e: { name: string }) => { commands.push(e.name); return { value: { command: e.name } } }) as never)
    await start($)
    await w.tick(2)
    const first = JSON.parse(w.files['/state/doorbell.json']!).at
    await reload($)
    expect(JSON.parse(w.files['/state/doorbell.json']!).at).not.toBe(first)
    expect(commands).toEqual(['ask', 'ask'])
    w.append(ans('D2', 'blue'))
    await w.tick(3)
    expect(w.out.prompts).toEqual(['The designer answered D2 on the board: "blue". Act on it, then clear it with ringmaster answer D2.'])
  })

  test('starts at the end of the file the first time, then rings each new line once', async ($, on) => {
    const w = world(on, { bell: JSON.stringify(ans('D1', 'old')) + '\n' })
    await start($)
    await w.tick(2)
    expect(w.out.prompts).toEqual([])
    w.append(ans('D2', 'blue, with a rim'))
    await w.tick(3)
    expect(w.out.prompts).toEqual(['The designer answered D2 on the board: "blue, with a rim". Act on it, then clear it with ringmaster answer D2.'])
    expect(JSON.parse(w.files[OFFSET]!).offset).toBe(enc.encode(w.files[BELL]!).length)
  })

  test('every kind reads as a turn of its own, and none starts with an item id', async ($, on) => {
    const w = world(on, { bell: '' })
    await start($)
    await w.tick()
    const kinds = [
      ans('L4', ''),
      { at: 't', kind: 'next', text: 'fix the rim', id: 'T3' },
      { at: 't', kind: 'next', text: 'use gemini', id: 'T4', agent: 'agy' },
      { at: 't', kind: 'next', text: 'gemini medium', id: 'T4a', agent: 'agy', model: 'gemini-4-neon', effort: 'medium' },
      { at: 't', kind: 'next', text: 'opus high', id: 'T4b', model: 'opus', effort: 'high' },
      { at: 't', kind: 'start', text: 'tune audio' },
      { at: 't', kind: 'cancel', text: 'tune audio', whose: 'PM' },
      { at: 't', kind: 'move', text: 'a', other: 'b', how: 'up', whose: 'PM' }, // rung before T1061: a kind it no longer knows
      { at: 't', kind: 'move' },
      { at: 't', kind: 'edit', id: 'T5', text: ' tune the audio, then the rim ', list: 'todo' },
      { at: 't', kind: 'nudge', id: 'T30', text: 'a nudged line' },
      { at: 't', kind: 'release-prep', id: 'W-release', text: '43 features and fixes since v0.3.1', version: 'v0.4.0', count: 10 },
      { at: 't', kind: 'release-go', version: 'v0.4.0', count: 15, text: 'Release v0.4.0', command: "git tag -a v0.4.0 main -m 'v0.4.0'", moved: ['T88'], to: 'v0.5.0' },
      { at: 't', kind: 'deploy-go', version: 'v0.11.0', text: 'Deploy v0.11.0', command: 'ringmaster release deploy v0.11.0' },
      { at: 't', kind: 'held-merge', id: 'L9', text: 'The designer answered L9 Good; main was red, so the harness held the merge, and on green it stopped: x. Nothing was merged.' },
      { at: 't', kind: 'run-verify-failed', id: 'R-pub', text: 'R-pub answered Done, but its check failed: game.js is older than the bundle', verify: 'test study/game.js -nt bundle.js' },
      { at: 't', kind: 'concept', id: 'Q9', question: 'Q7', project: 'game', slug: 'the-lantern', where: 'public', text: '# The lantern' },
      { at: 't', kind: 'concept', id: 'Q12', question: 'Q10', project: 'ringmaster', slug: 'decks', where: 'private', text: '# Decks' },
    ]
    for (const k of kinds) { w.append(k); await w.tick() }
    expect(w.out.prompts).toEqual([
      'The designer withdrew their answer to L4 on the board.',
      'Queued by the designer: fix the rim',
      'Queued by the designer (Gemini / AGENT=agy): use gemini',
      'Queued by the designer (Gemini · Medium / AGENT=agy MODEL=gemini-4-neon EFFORT=medium): gemini medium',
      'Queued by the designer (Opus · High / MODEL=opus EFFORT=high): opus high',
      'Start todo: tune audio',
      'Designer cancelled "tune audio" for you (your queue): it is back on their to-do list.',
      'The designer did something on the board (move: "a").',
      'The designer did something on the board (move).',
      'Designer edited their to-do T5: "tune the audio, then the rim".',
      "The designer nudged T30: start it next, as soon as a member is free, and post when it starts or why it can't yet.",
      'The designer asked you to prep the next release from the board\'s warning ("43 features and fixes since v0.3.1"): v0.4.0, 10 features and fixes. See ringmaster guide release. Run ringmaster release plan, then if needed ringmaster release ready <v> for the version, so it reads ready in the Flow map\'s Release details, where Release… is the designer\'s go; if it can\'t be readied yet, tell the designer why.',
      "The designer said go on v0.4.0 from the board's release dialog (Release, confirmed): 15 features and fixes. T88 hadn't landed and moved on to v0.5.0. See ringmaster guide release. It is ready in the plan: run its tag command, then ringmaster release tagged v0.4.0; the dialog says Releasing until then.\ngit tag -a v0.4.0 main -m 'v0.4.0'",
      'The designer said deploy v0.11.0 from the board (confirmed). See ringmaster guide release. Run its command (below): it deploys the tag from a worktree and marks v0.11.0 deployed or deploy-failed itself. If it fails, tell the designer why.\nringmaster release deploy v0.11.0',
      'The designer answered L9 Good; main was red, so the harness held the merge, and on green it stopped: x. Nothing was merged.',
      "The designer's Done on a run item didn't check out: R-pub answered Done, but its check failed: game.js is older than the bundle. The step most likely didn't happen: look, then ask again or do it another way.",
      'The designer saved a concept from Q7 on the board, as knowledge/the-lantern.md (public). Run ringmaster concept save game the-lantern: it writes the text they saved (concepts.json, draft Q9) on the branch knowledge/the-lantern, opens its PR and merges it once the checks pass (one concept file: no suite, D-T508save). Save is their go to merge that one file: no merge ask. If it refuses, or leaves the merge for later, say so to the designer.',
      'The designer saved a concept from Q10 on the board, as knowledge/decks.md (private). Run ringmaster concept save ringmaster decks: it writes the text they saved (concepts.json, draft Q12) and commits it. If it refuses, say so to the designer.',
    ])
    for (const p of w.out.prompts) expect(/^[A-Za-z][\w-]*:/.test(p) && !/^(Queued by the designer|Start todo):/.test(p)).toBe(false)
  })

  test('a release-prep line as the board writes it since T635 (no id) rings the PM, saying it reads ready there, no Cut (T660)', async ($, on) => {
    const w = world(on, { bell: '' })
    await start($)
    await w.tick()
    // core/board/actions.mjs's release-prep case: bell(p, { kind, version, count, text }), with v and at added
    w.append({ v: 1, at: '2026-11-22T12:00:01Z', kind: 'release-prep', version: 'v0.45.0', count: 12, text: '12 features and fixes since v0.44.0' })
    await w.tick(3)
    expect(w.out.prompts).toHaveLength(1)
    expect(w.out.prompts[0]).toContain('prep the next release from the board\'s warning ("12 features and fixes since v0.44.0"): v0.45.0, 12 features and fixes.')
    expect(w.out.prompts[0]).toContain('reads ready in the Flow map\'s Release details, where Release… is the designer\'s go')
    expect(w.out.prompts[0]).not.toMatch(/\bCut\b/)
  })

  test('an alarm\'s Not now wakes no one (T221): one digest phrase, carried by the next prompt', async ($, on) => {
    const w = world(on, { bell: '' })
    await start($)
    await w.tick()
    w.append({ at: 't', kind: 'dismiss', id: 'W-tmp', text: '/tmp is 82% full: clear some space' })
    await w.tick(3)
    expect(w.out.prompts).toEqual([])
    expect(JSON.parse(w.files['/state/bell-digest.json']!).map((x: { text: string }) => x.text)).toEqual([
      'the designer answered "Not now" to the alarm W-tmp ("/tmp is 82% full: clear some space"), hidden until it clears and comes back: don\'t raise it till then',
    ])
    // the next thing that rings carries it, once
    w.append({ at: 't', kind: 'next', text: 'fix the rim' })
    await w.tick()
    expect(w.out.prompts).toEqual(['Queued by the designer: fix the rim\n\nThe harness, since your last turn: the designer answered "Not now" to the alarm W-tmp ("/tmp is 82% full: clear some space"), hidden until it clears and comes back: don\'t raise it till then.'])
    await w.tick()
    expect(JSON.parse(w.files['/state/bell-digest.json']!)).toEqual([])
  })

  test('a plain card-chat note wakes no one (T452): a digest phrase; a scope change and a note to the PM ring', async ($, on) => {
    const w = world(on, { bell: '' })
    await start($)
    await w.tick()
    const note = (o: object) => ({ at: 't', kind: 'card-note', id: 'T7', member: 'eng2', text: 'make the rim thicker', scope: false, delivered: 'sent', ...o })
    w.append(note({}), note({ delivered: 'held', text: 'and cream, not white' }))
    await w.tick(3)
    expect(w.out.prompts).toEqual([])
    expect(JSON.parse(w.files['/state/bell-digest.json']!).map((x: { text: string }) => x.text)).toEqual([
      'the designer sent a note in T7\'s card chat (sent it to eng2): "make the rim thicker"',
      'the designer sent a note in T7\'s card chat (it is held for eng2 (the designer\'s Wake, or your next send-back on its branch, delivers it)): "and cream, not white"',
    ])
    w.append(note({ scope: true, text: 'drop the glow; only the rim' }))
    await w.tick()
    expect(w.out.prompts).toHaveLength(1)
    expect(w.out.prompts[0]).toMatch(/^The designer changed T7's scope in its card chat and sent it to eng2: "drop the glow; only the rim". Update the brief\.\n\nThe harness, since your last turn: the designer sent a note in T7's card chat/)
    w.append(note({ delivered: 'pm', text: 'the rim flickers on load' }))
    await w.tick(2)
    expect(w.out.prompts[1]).toBe('Needs work from the card chat: the designer sent a note on T7, whose done (eng2\'s) is in your review: "the rim flickers on load". Fold it into the review: send it back with ringmaster reply --back --why designer eng2 "<what to fix>", or say why not.')
  })

  test('a release go for a version already tagged wakes no one (T223): a digest phrase only; a fresh go still wakes', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files[DATA + 'releases.json'] = JSON.stringify([{ version: 'v0.15.0', items: [], status: 'tagged' }, { version: 'v0.16.0', items: ['T9'], status: 'ready' }])
    await start($)
    await w.tick()
    const go = (version: string) => ({ at: 't', kind: 'release-go', version, count: 3, text: 'Release ' + version, command: `git tag -a ${version} main -m '${version}'` })
    w.append(go('v0.15.0'))
    await w.tick(3)
    expect(w.out.prompts).toEqual([])
    expect(JSON.parse(w.files['/state/bell-digest.json']!).map((x: { text: string }) => x.text)).toEqual([
      'the designer said go on v0.15.0 again, already tagged: nothing to do',
    ])
    w.append(go('v0.16.0'))
    await w.tick()
    expect(w.out.prompts).toHaveLength(1)
    expect(w.out.prompts[0]).toMatch(/^The designer said go on v0\.16\.0 /)
  })

  test('a queued card the PM has already taken, held or classified wakes no one (T223); a fresh untouched one still wakes', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files[DATA + 'next.json'] = JSON.stringify([
      { at: 't', id: 'T5', text: 'held one', hold: { reason: 'after T4', at: 't' } },
      { at: 't', id: 'T6', text: 'classified one', category: 'fix' },
      { at: 't', id: 'T8', text: 'fresh one' },
    ])
    w.files[DATA + 'taken.json'] = JSON.stringify([{ id: 'T7', text: 'taken one', at: 't' }])
    await start($)
    await w.tick()
    w.append(
      { at: 't', kind: 'next', text: 'held one', id: 'T5' },
      { at: 't', kind: 'next', text: 'classified one', id: 'T6' },
      { at: 't', kind: 'next', text: 'taken one', id: 'T7' },
    )
    await w.tick(3)
    expect(w.out.prompts).toEqual([])
    expect(JSON.parse(w.files['/state/bell-digest.json']!).map((x: { text: string }) => x.text)).toEqual([
      'the designer queued T5 ("held one"), already held',
      'the designer queued T6 ("classified one"), already classified',
      'the designer queued T7 ("taken one"), already taken',
    ])
    w.append({ at: 't', kind: 'next', text: 'fresh one', id: 'T8' }, { at: 't', kind: 'next', text: 'no number' })
    await w.tick()
    expect(w.out.prompts).toHaveLength(1)
    expect(w.out.prompts[0]).toMatch(/^The designer, on the board:\n- Queued by the designer: fresh one\n- Queued by the designer: no number\n\nThe harness, since your last turn: /)
  })

  test('a card the board queued with its own guess (T465, categoryBy: board) wakes the PM; the PM\'s or designer\'s category stays quiet', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files[DATA + 'next.json'] = JSON.stringify([
      { at: 't', id: 'T6', text: 'the rim crashes', category: 'fix', categoryBy: 'board' },
      { at: 't', id: 'T7', text: 'classified one', category: 'fix' },
    ])
    await start($)
    await w.tick()
    w.append({ at: 't', kind: 'next', text: 'the rim crashes', id: 'T6' })
    await w.tick(3)
    expect(w.out.prompts).toEqual(['Queued by the designer: the rim crashes'])
    w.append({ at: 't', kind: 'next', text: 'classified one', id: 'T7' })
    await w.tick(3)
    expect(w.out.prompts).toHaveLength(1)
    expect(JSON.parse(w.files['/state/bell-digest.json']!).map((x: { text: string }) => x.text)).toEqual([
      'the designer queued T7 ("classified one"), already classified',
    ])
  })

  test('a study made on a thread (T406) wakes the PM though the board queued it as research: its line says study:true', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files[DATA + 'next.json'] = JSON.stringify([
      { at: 't', id: 'T6', text: 'Study: three rims', category: 'research', question: 'Q3' },
      { at: 't', id: 'T7', text: 'classified one', category: 'research' },
    ])
    await start($)
    await w.tick()
    w.append({ at: 't', kind: 'next', text: 'Study: three rims', id: 'T6', question: 'Q3', study: true })
    await w.tick(3)
    expect(w.out.prompts).toEqual(['Queued by the designer: Study: three rims'])
    // without study:true, a research card the PM classified is still quiet
    w.append({ at: 't', kind: 'next', text: 'classified one', id: 'T7' })
    await w.tick(3)
    expect(w.out.prompts).toHaveLength(1)
  })

  test('a study sent back (T406) rings: its title, card, page, round and words, what to do, nothing to clear, and its images', async ($, on) => {
    const w = world(on, { bell: '' })
    await start($)
    await w.tick()
    w.append({ at: 't', kind: 'study', name: 'rim', title: 'Rim — three ways', text: ' The third is too dark. ', url: 'https://x/preview/rim/', round: 2, card: 'T9', images: ['/d/attachments/a-1.png'] })
    await w.tick(2)
    w.append({ at: 't', kind: 'study', name: 'sky', title: 'Sky', text: 'Bluer.', url: '/api/study?name=sky', round: 3 })
    await w.tick(2)
    // a study line missing its words is a broken line: skipped, never rung
    w.append({ at: 't', kind: 'study', name: 'x', url: 'u' })
    await w.tick(2)
    expect(w.out.prompts[0]).toBe('The designer sent the study "Rim — three ways" (T9, https://x/preview/rim/) back for round 2 on the board: "The third is too dark.". Resume T9\'s member with --back --why designer if its conversation is recorded, else re-brief T9, and republish it at the same address (ringmaster previews publish rim <folder>). Nothing to clear: it isn\'t on the queue. Open the images below before acting on it.\nImages: /d/attachments/a-1.png')
    expect(w.out.prompts[1]).toBe('The designer sent the study "Sky" (/api/study?name=sky) back for round 3 on the board: "Bluer.". Brief the study\'s next round, and republish it at the same address (ringmaster previews publish sky <folder>). Nothing to clear: it isn\'t on the queue.')
    expect(w.out.prompts).toHaveLength(2)
  })

  test('a project study sent back (T406 review 1) says to redo it in its folder, with its full address, and never to publish it by hand', async ($, on) => {
    const w = world(on, { bell: '' })
    await start($)
    await w.tick()
    w.append({ at: 't', kind: 'study', name: 'proj--pages-intro-study', title: 'Intro study', text: 'Shorter.', url: 'https://x/preview/proj--pages-intro-study/', round: 2, source: '/p/pages/intro-study' })
    await w.tick(2)
    expect(w.out.prompts[0]).toBe('The designer sent the study "Intro study" (https://x/preview/proj--pages-intro-study/) back for round 2 on the board: "Shorter.". Brief the study\'s next round, and redo it in /p/pages/intro-study (the board republishes it at the same address when it\'s opened: don\'t run ringmaster previews publish). Nothing to clear: it isn\'t on the queue.')
    expect(w.out.prompts[0]).not.toContain('previews publish proj')
  })

  test('a card queued, classified, sent back and queued again still wakes (T223): back in To do it lost its category', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files[DATA + 'next.json'] = JSON.stringify([{ at: 't', id: 'T5', text: 'tune audio', category: 'fix' }])
    await start($)
    await w.tick()
    // queued and classified by the time it rings: no wake
    w.append({ at: 't', kind: 'next', text: 'tune audio', id: 'T5' })
    await w.tick(3)
    expect(w.out.prompts).toEqual([])
    // the designer sends it back to To do (the board drops its category, actions.mjs unqueue) and queues it again
    w.files[DATA + 'next.json'] = JSON.stringify([{ at: 't', id: 'T5', text: 'tune audio' }])
    w.append({ at: 't', kind: 'cancel', text: 'tune audio', whose: 'PM', id: 'T5' }, { at: 't', kind: 'next', text: 'tune audio', id: 'T5' })
    await w.tick()
    expect(w.out.prompts).toHaveLength(1)
    expect(w.out.prompts[0]).toContain('- The designer queued T5 again after cancelling it: their last press is Queue.')
  })

  test('a card queued again within 10 minutes of its cancel wakes the PM even when taken (T441), saying the last press is Queue', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files[DATA + 'next.json'] = JSON.stringify([])
    w.files[DATA + 'taken.json'] = JSON.stringify([])
    // the check-in (every 10 minutes) finds nothing new: only the bell lines ring
    on('process.run', (async () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })) as never)
    await start($)
    await w.tick()
    w.append({ at: 't', kind: 'cancel', text: 'tune audio', whose: 'PM', id: 'T5' })
    await w.tick(2)
    expect(w.out.prompts).toEqual(['Designer cancelled "tune audio" for you (your queue): it is back on their to-do list.'])
    // the PM took it before the cancel reached it; the designer queues it again
    w.files[DATA + 'taken.json'] = JSON.stringify([{ id: 'T5' }])
    await w.clock.advance(5 * 60_000)
    w.append({ at: 't', kind: 'next', text: 'tune audio', id: 'T5', model: 'opus' })
    await w.tick(2)
    expect(w.out.prompts[1]).toBe("The designer queued T5 again after cancelling it: their last press is Queue. If you already took it, it stays taken; don't act on the earlier cancel. Queued (Opus / MODEL=opus): tune audio")
    expect(w.files['/state/bell-digest.json'] ?? '').not.toContain('T5')
  })

  test('a card queued again more than 10 minutes after its cancel, already taken, goes to the digest as before (T441)', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files[DATA + 'next.json'] = JSON.stringify([])
    // the check-in (every 10 minutes) finds nothing new: only the bell lines ring
    on('process.run', (async () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })) as never)
    await start($)
    await w.tick()
    w.append({ at: 't', kind: 'cancel', text: 'tune audio', whose: 'PM', id: 'T5' })
    await w.tick(2)
    expect(w.out.prompts).toHaveLength(1)
    w.files[DATA + 'taken.json'] = JSON.stringify([{ id: 'T5' }])
    await w.clock.advance(10 * 60_000)
    w.append({ at: 't', kind: 'next', text: 'tune audio', id: 'T5' })
    await w.tick(3)
    expect(w.out.prompts).toHaveLength(1)
    // the next prompt carries it in the digest
    w.append({ at: 't', kind: 'next', text: 'other', id: 'T6' })
    await w.tick(2)
    expect(w.out.prompts[1]).toContain('the designer queued T5 ("tune audio"), already taken')
  })

  test('a cancel whose card is back in next.json or taken.json by the time it rings reads as undone; one still in To do reads as before (T441)', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files[DATA + 'next.json'] = JSON.stringify([{ at: 't', id: 'T5', text: 'tune audio' }])
    w.files[DATA + 'taken.json'] = JSON.stringify([{ id: 'T7' }])
    await start($)
    await w.tick()
    w.append({ at: 't', kind: 'cancel', text: 'tune audio', whose: 'PM', id: 'T5' })
    await w.tick(2)
    w.append({ at: 't', kind: 'cancel', text: 'fix rim', whose: 'eng1', id: 'T7' })
    await w.tick(2)
    w.append({ at: 't', kind: 'cancel', text: 'hub', whose: 'PM', id: 'T8' })
    await w.tick(2)
    expect(w.out.prompts).toEqual([
      'The designer cancelled T5 ("tune audio") for you (your queue) and then queued it again: it stands queued. Don\'t act on the cancel.',
      'The designer cancelled T7 ("fix rim") for eng1 and then queued it again: it stands queued (you have taken it: it stays taken). Don\'t act on the cancel.',
      'Designer cancelled "hub" for you (your queue): it is back on their to-do list.',
    ])
  })

  test('a cancel and its re-queue in one poll (T441): the cancel reads as undone, the queued line says it was queued again', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files[DATA + 'next.json'] = JSON.stringify([{ at: 't', id: 'T5', text: 'tune audio' }])
    await start($)
    await w.tick()
    w.append({ at: 't', kind: 'cancel', text: 'tune audio', whose: 'PM', id: 'T5' }, { at: 't', kind: 'next', text: 'tune audio', id: 'T5' })
    await w.tick(2)
    expect(w.out.prompts).toEqual([[
      'The designer, on the board:',
      '- The designer cancelled T5 ("tune audio") for you (your queue) and then queued it again: it stands queued. Don\'t act on the cancel.',
      "- The designer queued T5 again after cancelling it: their last press is Queue. If you already took it, it stays taken; don't act on the earlier cancel. Queued: tune audio",
    ].join('\n')])
  })

  test('a started, queued or edited to-do with images names their paths, so the PM opens them (D257)', async ($, on) => {
    const w = world(on, { bell: '' })
    await start($)
    await w.tick()
    for (const k of [
      { at: 't', kind: 'start', text: 'fix the rim', id: 'T3', images: ['/p/.ringmaster/attachments/a.png', '/p/.ringmaster/attachments/b.jpg'] },
      { at: 't', kind: 'next', text: 'tune audio', id: 'T4', images: ['/p/.ringmaster/attachments/c.webp'] },
      { at: 't', kind: 'edit', id: 'T5', text: 'hub', list: 'todo', images: ['/p/.ringmaster/attachments/d.png'] },
      { at: 't', kind: 'next', text: 'no pictures', images: [] },
    ]) { w.append(k); await w.tick() }
    expect(w.out.prompts).toEqual([
      'Start todo: fix the rim\nImages: /p/.ringmaster/attachments/a.png, /p/.ringmaster/attachments/b.jpg',
      'Queued by the designer: tune audio\nImages: /p/.ringmaster/attachments/c.webp',
      'Designer edited their to-do T5: "hub".\nImages: /p/.ringmaster/attachments/d.png',
      'Queued by the designer: no pictures',
    ])
  })

  test('a queued or started to-do with a screen recording names it on a line of its own, with the frames command (T229)', async ($, on) => {
    const w = world(on, { bell: '' })
    await start($)
    await w.tick()
    for (const k of [
      { at: 't', kind: 'next', text: 'the menu jumps', id: 'T6', images: ['/p/.ringmaster/attachments/a.png', '/p/.ringmaster/attachments/r.mov'] },
      { at: 't', kind: 'start', text: 'the sheet flickers', id: 'T7', images: ["/My Work/Bob's app/.ringmaster/attachments/s.mp4"] },
    ]) { w.append(k); await w.tick() }
    expect(w.out.prompts).toEqual([
      "Queued by the designer: the menu jumps\nImages: /p/.ringmaster/attachments/a.png\nRecording: /p/.ringmaster/attachments/r.mov (cut it into frames and find the glitch's before briefing: ringmaster frames '/p/.ringmaster/attachments/r.mov')",
      // quoted for the shell: a project path with a space (or a quote) still copies as one argument
      "Start todo: the sheet flickers\nRecording: /My Work/Bob's app/.ringmaster/attachments/s.mp4 (cut it into frames and find the glitch's before briefing: ringmaster frames '/My Work/Bob'\\''s app/.ringmaster/attachments/s.mp4')",
    ])
  })

  test('a member\'s question or blocker rings plainly, with how to answer; mixed with designer lines, the list says "New for you"', async ($, on) => {
    const w = world(on, { bell: '' })
    await start($)
    await w.tick()
    w.append({ v: 1, at: 't', kind: 'member', who: 'eng10', said: 'question', text: 'Which port does the preview use?' })
    await w.tick()
    w.append({ v: 1, at: 't', kind: 'member', who: 'eng3', said: 'blocked', text: 'the PC is down' }, ans('D4', 'yes'))
    await w.tick()
    w.append({ at: 't', kind: 'member', said: 'question', text: 'no who' })
    await w.tick(2)
    expect(w.out.prompts).toEqual([
      'eng10 asks: "Which port does the preview use?". Answer with ringmaster reply eng10 "<answer>" (it says if anything more is needed).',
      'New for you:\n- eng3 is blocked: "the PC is down". Unblock them, then answer with ringmaster reply eng3 "<answer>" (it says if anything more is needed).\n- The designer answered D4 on the board: "yes". Act on it, then clear it with ringmaster answer D4.',
    ])
  })

  // T1066: a member's line waits for the PM to be idle, and one it has answered by then is only a digest phrase
  const INBOX = DATA + 'inbox/eng3.jsonl'
  const s = (n: number) => new Date(at + n * 1000).toISOString()
  const bell = (n: number, text: string, said = 'question') => ({ v: 1, at: s(n), kind: 'member', who: 'eng3', said, text })
  const line = (n: number | null, kind: string, text: string, more = {}) => ({ ...(n === null ? {} : { at: s(n) }), kind, text, ...more })
  const jsonl = (...l: (object | string)[]) => l.map(x => (typeof x === 'string' ? x : JSON.stringify(x)) + '\n').join('')
  const turns = (on: On) => {
    on('turn.start', async (_$, e) => ({ turnId: e.turnId }))
    on('turn.complete', async (_$, e) => ({ text: e.answer }))
  }
  const begin = async ($: any, w: ReturnType<typeof world>) => { await $.turn.start({ text: 'x', turnId: 't1' }); await w.clock.settle() }
  const end = async ($: any, w: ReturnType<typeof world>) => { await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' }); await w.clock.settle() }
  const digest = (w: ReturnType<typeof world>) => (JSON.parse(w.files['/state/bell-digest.json'] ?? '[]') as { text: string }[]).map(x => x.text)

  test('a member\'s question the PM answers in the turn it came in wakes no one (T1066): the digest names it', async ($, on) => {
    const w = world(on, { bell: '' })
    turns(on)
    await start($)
    await w.tick()
    for (const said of ['question', 'blocked']) {
      w.files[INBOX] = jsonl(line(1, said, 'Which port?'))
      await begin($, w)
      w.append(bell(2, 'Which port?', said))
      await w.tick(3)
      expect(w.out.prompts).toEqual([])
      expect(JSON.parse(w.files[OFFSET]!).held).toHaveLength(1)
      w.files[INBOX] += jsonl(line(5, 'answer', '4790'))
      await end($, w)
      await w.tick(2)
      expect(w.out.prompts).toEqual([])
      expect(JSON.parse(w.files[OFFSET]!)).toEqual({ offset: enc.encode(w.files[BELL]!).length })
    }
    expect(digest(w)).toEqual(['eng3 asked ("Which port?"), already answered: nothing to do', 'eng3 was blocked ("Which port?"), already answered: nothing to do'])
  })

  test('a member\'s question not surely answered rings once the PM is idle (T1066)', async ($, on) => {
    const w = world(on, { bell: '' })
    turns(on)
    await start($)
    await w.tick()
    const q = line(1, 'question', 'Which port?'), a = line(5, 'answer', '4790')
    const cases: [string, string | undefined][] = [
      ['no answer', jsonl(q)],
      ['a harness notice', jsonl(q, { ...a, notice: true })],
      ['the harness\'s own answer', jsonl(q, { ...a, by: 'harness' })],
      ['a card note', jsonl(q, { ...a, cardNote: true })],
      ['two asks, one answer', jsonl(line(0, 'blocked', 'the PC is down'), q, a)],
      ['two asks, one answer, this one first', jsonl(q, line(3, 'question', 'And which host?'), a)],
      ['answered before it was asked', jsonl(line(-9, 'question', 'Which port?'), line(-5, 'answer', '4790'), q)],
      ['no inbox', undefined],
      ['no such ask', jsonl(line(1, 'question', 'Another?'), a)],
      ['a broken line', jsonl(q, '{"at":', a)],
      ['an ask with no time', jsonl(line(null, 'question', 'Which port?'), a)],
      ['an answer with no time', jsonl(q, line(null, 'answer', '4790'))],
      ['a line between with no time', jsonl(q, line(null, 'progress', 'x'), a)],
    ]
    for (const [why, inbox] of cases) {
      if (inbox === undefined) delete w.files[INBOX]; else w.files[INBOX] = inbox
      const n = w.out.prompts.length
      await begin($, w)
      w.append(bell(2, 'Which port?'))
      await w.tick(2)
      expect([why, w.out.prompts.length]).toEqual([why, n])
      await end($, w)
      await w.tick(2)
      expect([why, ...w.out.prompts.slice(n)]).toEqual([why, 'eng3 asks: "Which port?". Answer with ringmaster reply eng3 "<answer>" (it says if anything more is needed).'])
    }
    expect(digest(w)).toEqual([])
  })

  test('of two questions, the answered one is a phrase and the one asked after it rings (T1066)', async ($, on) => {
    const w = world(on, { bell: '' })
    turns(on)
    await start($)
    await w.tick()
    await begin($, w)
    w.files[INBOX] = jsonl(line(1, 'question', 'Which port?'), line(3, 'answer', '4790'), line(4, 'progress', 'x'), line(5, 'question', 'Which port?'))
    w.append(bell(2, 'Which port?'), bell(6, 'Which port?'))
    await end($, w)
    await w.tick(2)
    expect(w.out.prompts).toHaveLength(1)
    expect(w.out.prompts[0]).toMatch(/^eng3 asks: "Which port\?"\. .*\n\nThe harness, since your last turn: eng3 asked \("Which port\?"\), already answered/)
  })

  test('two questions and then one answer both ring (T1066)', async ($, on) => {
    const w = world(on, { bell: '' })
    turns(on)
    await start($)
    await w.tick()
    await begin($, w)
    w.files[INBOX] = jsonl(line(1, 'question', 'Which port?'), line(3, 'blocked', 'the PC is down'), line(9, 'answer', '4790'))
    w.append(bell(2, 'Which port?'), bell(4, 'the PC is down', 'blocked'))
    await end($, w)
    await w.tick(2)
    expect(w.out.prompts).toHaveLength(1)
    expect(w.out.prompts[0]).toMatch(/^New for you:\n- eng3 asks: "Which port\?".*\n- eng3 is blocked: "the PC is down"/)
    expect(digest(w)).toEqual([])
  })

  test('a question rings once, later, when the write or the prompt it went out with failed (T1066)', async ($, on) => {
    const w = world(on, { bell: '' })
    turns(on)
    await start($)
    await w.tick()
    let n = 0
    for (const fail of [OFFSET, 'reject', 'drop']) {
      await begin($, w)
      w.append(bell(2, `Which port, ${fail}?`))
      await w.tick()
      w.out.fail = fail
      await end($, w)
      await w.tick(2)
      expect(w.out.prompts).toHaveLength(n)
      // on disk too, for a restart
      expect(JSON.parse(w.files[OFFSET]!).held).toMatchObject([{ who: 'eng3', text: `Which port, ${fail}?` }])
      w.out.fail = ''
      await w.tick(3)
      expect(w.out.prompts).toHaveLength(++n)
      expect(w.out.prompts[n - 1]).toContain(`Which port, ${fail}?`)
    }
  })

  test('a write that fails once the held lines are let go loses none of them (T1066)', async ($, on) => {
    const w = world(on, { bell: '' })
    turns(on)
    await start($)
    await w.tick()
    let n = 0
    for (const fail of ['/state/bell-digest.json', '/state/bell-rung.json']) {
      await begin($, w)
      // eng3's is answered, a digest phrase; eng1's isn't, and an open ask of the asker's is marked rung before it rings
      w.files[INBOX] = jsonl(line(1, 'question', 'Which port?'), line(9, 'answer', '4790'))
      w.files[DATA + 'asker-asks.jsonl'] = jsonl({ kind: 'ask', id: `Q${n + 1}`, at: s(1), text: 'What is next?' })
      w.append(bell(2, 'Which port?'), { ...bell(3, `Which name, ${fail}?`), who: 'eng1' })
      await w.tick()
      w.out.fail = fail
      await end($, w)
      await w.tick(2)
      expect(w.out.prompts.filter(p => p.includes('eng1 asks'))).toHaveLength(n)
      expect(JSON.parse(w.files[OFFSET]!).held).toContainEqual(expect.objectContaining({ who: 'eng1' }))
      w.out.fail = ''
      await w.tick(3)
      expect(w.out.prompts.filter(p => p.includes('eng1 asks'))).toHaveLength(++n)
      expect(w.out.prompts.filter(p => p.includes('eng3 asked ("Which port?"), already answered'))).toHaveLength(n)
    }
    // the poll that failed says so once, not every second
    expect(w.out.logs).toBe(1)
  })

  test('a held question survives a reload and a restart, and goes with a line that rings sooner (T1066)', async ($, on) => {
    const w = world(on, { bell: '' })
    turns(on)
    await start($)
    await w.tick()
    await begin($, w)
    w.append(bell(2, 'Which port?'))
    await w.tick()
    await reload($)
    await w.tick(2)
    expect(w.out.prompts).toEqual([])
    w.append(ans('D4', 'yes'))
    await w.tick(2)
    expect(w.out.prompts).toHaveLength(1)
    expect(w.out.prompts[0]).toMatch(/^New for you:\n- eng3 asks: "Which port\?".*\n- The designer answered D4/)
    await end($, w)
    await w.tick(2)
    expect(w.out.prompts).toHaveLength(1)
  })

  test('a question held when the PM stopped rings when it starts again (T1066)', async ($, on) => {
    const w = world(on, { bell: '', offset: 0 })
    w.files[OFFSET] = JSON.stringify({ offset: 0, held: [bell(2, 'Which port?'), { kind: 'member' }] })
    await start($)
    await w.tick(3)
    expect(w.out.prompts).toHaveLength(1)
    expect(w.out.prompts[0]).toContain('eng3 asks: "Which port?"')
  })

  test('a Codex bell offers resume, acknowledgment and end (T705)', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files['/state/sessions.json'] = JSON.stringify({ last: { eng1: { agent: 'codex' } } })
    await start($)
    await w.tick()
    for (const said of ['blocked', 'question'] as const) {
      w.append({ v: 1, at: 't', kind: 'member', who: 'eng1', said, text: 'waiting' })
      await w.tick()
    }
    expect(w.out.prompts).toHaveLength(2)
    for (const prompt of w.out.prompts) {
      expect(prompt).toContain('ringmaster reply eng1 "<answer>" resumes Codex')
      expect(prompt).toContain('ringmaster reply --ack eng1 closes this without a run')
      expect(prompt).toContain('ringmaster reply --end eng1 "<why>"')
    }
  })

  test('an agy member\'s blocker or question asks for the reply alone: it has no SendMessage (T239)', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files['/state/sessions.json'] = JSON.stringify({ members: [], last: { eng1: { session: 's', branch: 'b', agent: 'agy' }, eng2: { session: 't', branch: 'c' } } })
    await start($)
    await w.tick()
    w.append({ v: 1, at: 't', kind: 'member', who: 'eng1', said: 'blocked', text: 'the guard refuses invoke_subagent' })
    await w.tick()
    w.append({ v: 1, at: 't', kind: 'member', who: 'eng2', said: 'question', text: 'which port?' })
    await w.tick(2)
    expect(w.out.prompts).toEqual([
      'eng1 is blocked: "the guard refuses invoke_subagent". Unblock them, then answer with ringmaster reply eng1 "<answer>" (it runs on Antigravity: the reply alone resumes it).',
      'eng2 asks: "which port?". Answer with ringmaster reply eng2 "<answer>" (it says if anything more is needed).',
    ])
  })

  test('while a prompt waits for the turn to end, nothing else goes out; what came meanwhile follows as one prompt', async ($, on) => {
    const w = world(on, { bell: '', hold: true })
    await start($)
    await w.tick()
    w.append(ans('D1', 'yes'))
    await w.tick()
    w.append({ at: 't', kind: 'next', text: 'x' }, { at: 't', kind: 'start', text: 'y' })
    await w.tick(3)
    expect(w.out.prompts.length).toBe(1)
    w.out.release.shift()!()
    await w.tick(2)
    expect(w.out.prompts[1]).toBe('The designer, on the board:\n- Queued by the designer: x\n- Start todo: y')
    w.out.release.shift()!()
    await w.tick(3)
    expect(w.out.prompts.length).toBe(2)
  })

  test('a batch of answers the board appends in one write (a look and its decide, T36) rings once', async ($, on) => {
    const w = world(on, { bell: '' })
    await start($)
    await w.tick()
    w.append(ans('L1', 'Good'), ans('D288', 'Merge: after the switcher'))
    await w.tick(3)
    expect(w.out.prompts).toEqual([
      'The designer, on the board:\n- The designer answered L1 on the board: "Good". Act on it, then clear it with ringmaster answer L1.\n- The designer answered D288 on the board: "Merge: after the switcher". Act on it, then clear it with ringmaster answer D288.',
    ])
  })

  test('Needs work on a paired look rings as the look\'s answer alone, saying its decide was withdrawn with it (T325)', async ($, on) => {
    const w = world(on, { bell: '' })
    await start($)
    await w.tick()
    w.append({ ...ans('L1', 'Needs work: the gap is off'), withdrew: 'D288' })
    await w.tick(3)
    expect(w.out.prompts).toEqual([
      'The designer answered L1 on the board: "Needs work: the gap is off". Its decide D288 was withdrawn with it (Needs work ends the pair): don\'t ask it again. Act on it, then clear it with ringmaster answer L1.',
    ])
  })

  test('a long paste kept as a file (T654) rides on a line of its own after the images, to read whole', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files[DATA + 'decisions.json'] = JSON.stringify({ look: [{ id: 'L1' }] })
    await start($)
    await w.tick()
    w.append({ ...ans('L1', 'Needs work: see the report'), images: ['/d/attachments/a-1.png', '/d/attachments/r-2.txt'] })
    await w.tick(2)
    expect(w.out.prompts[0]).toBe(`The designer answered L1 on the board: "Needs work: see the report". Act on it, then clear it with ringmaster answer L1. Open the images below before acting on it.\nImages: /d/attachments/a-1.png\nPasted text (the designer's words, read it whole): /d/attachments/r-2.txt`)
  })

  test('a to-do queued with a long paste kept as a file (T654) names it after its words, to read whole', async ($, on) => {
    const w = world(on, { bell: '' })
    await start($)
    await w.tick()
    w.append({ at: 't', kind: 'next', text: 'fix the report', id: 'T3', images: ['/d/attachments/r-2.txt'] })
    await w.tick(2)
    expect(w.out.prompts[0]).toBe(`Queued by the designer: fix the report\nPasted text (the designer's words, read it whole): /d/attachments/r-2.txt`)
  })

  test('an answer from before T396 (T382: a Needs work with its images as the text\'s last line) still names their paths on a line after the answer\'s, whole even when the words are cut', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files[DATA + 'decisions.json'] = JSON.stringify({ look: [{ id: 'L1' }, { id: 'L2' }] })
    await start($)
    await w.tick()
    const pics = ['/d/attachments/a-1.png', '/d/attachments/b-2.jpg']
    w.append(ans('L1', 'Needs work: the gap is off\nImages: ' + pics.join(', ')))
    await w.tick(2)
    w.append(ans('L2', 'Needs work: ' + 'x'.repeat(500) + '\nImages: ' + pics[0]))
    await w.tick(2)
    expect(w.out.prompts[0]).toBe(`The designer answered L1 on the board: "Needs work: the gap is off". Act on it, then clear it with ringmaster answer L1. Open the images below before acting on it.\nImages: ${pics.join(', ')}`)
    expect(w.out.prompts[1]).toContain('(cut: the whole answer is in decisions-answers.json')
    expect(w.out.prompts[1]).toMatch(/\nImages: \/d\/attachments\/a-1\.png$/)
  })

  test('the images sent with any answer (T396: the bell\'s images) follow on a line of their own, "Images: <path>, …", whole even when the words are cut', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files[DATA + 'decisions.json'] = JSON.stringify({ decide: [{ id: 'D1', title: 'Which header?', rec: 'Blue' }], look: [{ id: 'L1' }], run: [{ id: 'R1', commands: ['x'] }] })
    await start($)
    await w.tick()
    const pics = ['/d/attachments/a-1.png', '/d/attachments/b-2.jpg']
    w.append({ ...ans('D1', 'Blue: like this one'), images: pics })
    await w.tick(2)
    w.append({ ...ans('L1', 'Good'), images: [pics[0]] })
    await w.tick(2)
    w.append({ ...ans('R1', 'Done: ' + 'x'.repeat(500)), images: [pics[1]] })
    await w.tick(2)
    expect(w.out.prompts[0]).toBe(`The designer answered D1 ("Which header?"; your rec: Blue) on the board: "Blue: like this one". Act on it, then clear it with ringmaster answer D1. Open the images below before acting on it.\nImages: ${pics.join(', ')}`)
    expect(w.out.prompts[1]).toBe(`The designer answered L1 on the board: "Good". Act on it, then clear it with ringmaster answer L1. Open the images below before acting on it.\nImages: ${pics[0]}`)
    expect(w.out.prompts[2]).toContain('(cut: the whole answer is in decisions-answers.json')
    expect(w.out.prompts[2]).toMatch(/\nImages: \/d\/attachments\/b-2\.jpg$/)
  })

  test('only a look\'s answer has its "Images:" line lifted (T382): on a decide, or an item no longer listed, it stays the designer\'s words', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files[DATA + 'decisions.json'] = JSON.stringify({ decide: [{ id: 'D1' }] })
    await start($)
    await w.tick()
    w.append(ans('D1', 'Merge\nImages: /d/attachments/a-1.png'))
    await w.tick(2)
    w.append(ans('L9', 'Needs work: x\nImages: /d/attachments/a-1.png'))
    await w.tick(2)
    expect(w.out.prompts[0]).toBe('The designer answered D1 on the board: "Merge\nImages: /d/attachments/a-1.png". Act on it, then clear it with ringmaster answer D1.')
    expect(w.out.prompts[1]).not.toContain('Open the images')
  })

  test('an answer carries the item\'s title and the PM\'s rec, so the PM needn\'t open the files; a long one is cut and names them (T65)', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files[DATA + 'decisions.json'] = JSON.stringify({
      decide: [{ id: 'D348', title: 'T64: harness changes', q: 'Which to build?', rec: 'Build 1, 2, 3, 4 and 6' }, { id: 'D9', q: 'Long one?', rec: 'r'.repeat(300) }],
      look: [{ id: 'L2', what: 'the fold row' }],
    })
    await start($)
    await w.tick()
    w.append(ans('D348', 'Build 1, 2, 3, 4 and 6 now: one card'))
    await w.tick(2)
    w.append(ans('L2', 'Good: tighter'))
    await w.tick(2)
    w.append(ans('D9', 'x'.repeat(500)))
    await w.tick(2)
    expect(w.out.prompts[0]).toBe('The designer answered D348 ("T64: harness changes"; your rec: Build 1, 2, 3, 4 and 6) on the board: "Build 1, 2, 3, 4 and 6 now: one card". Act on it, then clear it with ringmaster answer D348.')
    expect(w.out.prompts[1]).toBe('The designer answered L2 ("the fold row") on the board: "Good: tighter". Act on it, then clear it with ringmaster answer L2.')
    expect(w.out.prompts[2]).toContain('(cut: the whole answer is in decisions-answers.json, the item in decisions.json)')
    expect(w.out.prompts[2]!.length).toBeLessThan(600)
  })

  test('an answer rings once: never again with the same text, never once ringmaster answer cleared it; a changed answer rings (T65)', async ($, on) => {
    const w = world(on, { bell: '' })
    await start($)
    await w.tick()
    w.append(ans('D1', 'yes'))
    await w.tick(2)
    w.append(ans('D1', 'yes'))
    await w.tick(2)
    expect(w.out.prompts.length).toBe(1)
    w.append(ans('D1', 'no, wait'))
    await w.tick(2)
    expect(w.out.prompts[1]).toContain('"no, wait"')
    w.files['/state/bell-cleared.json'] = JSON.stringify(['D2'])
    w.append(ans('D2', 'late duplicate'), { at: 't', kind: 'next', text: 'x' })
    await w.tick(2)
    expect(w.out.prompts[2]).toBe('Queued by the designer: x')
    w.append(ans('D2', 'again'))
    await w.tick(3)
    expect(w.out.prompts.length).toBe(3)
    expect(JSON.parse(w.files['/state/bell-rung.json']!)).toEqual({ D1: 'no, wait' })
  })

  test('a line still being written waits; a broken line is skipped; a restart resumes from the saved offset', async ($, on) => {
    const done = JSON.stringify(ans('D1', 'yes')) + '\n'
    const w = world(on, { bell: done, offset: 0 })
    w.files[BELL] += '{"at":"t","kind":"next","te'
    await start($)
    await w.tick(2)
    expect(w.out.prompts.length).toBe(1)
    w.files[BELL] += 'xt":"later"}\nnot json\n'
    await w.tick(2)
    expect(w.out.prompts).toEqual([expect.stringContaining('answered D1'), 'Queued by the designer: later'])
  })

  test('an offset past the end (a fresh file) reads from the start', async ($, on) => {
    const w = world(on, { bell: JSON.stringify(ans('D7', 'ok')) + '\n', offset: 5000 })
    await start($)
    await w.tick(2)
    expect(w.out.prompts).toEqual([expect.stringContaining('answered D7')])
  })

  test('a kind this doorbell doesn\'t know (a newer board) is said plainly, never dropped; it records the version it runs', async ($, on) => {
    const w = world(on, { bell: '' })
    await start($)
    await w.tick()
    expect(JSON.parse(w.files['/state/doorbell.json']!)).toMatchObject({ version: null })
    w.append({ v: 2, at: 't', kind: 'pin', id: 'T4', text: 'tune audio' })
    await w.tick(2)
    expect(w.out.prompts).toEqual(['The designer did something on the board (pin: T4 "tune audio").'])
    w.append({ at: 't', text: 'no kind at all' })
    await w.tick(2)
    expect(w.out.prompts.length).toBe(1)
  })

  test('it beats (T614): doorbell.json\'s beat is rewritten every 30 s, its load time kept, so the watchdog can tell hooks that stopped', async ($, on) => {
    const w = world(on, { bell: '' })
    await start($)
    const first = JSON.parse(w.files['/state/doorbell.json']!)
    expect(first.beat).toBe(first.at)
    await w.tick(29)
    expect(JSON.parse(w.files['/state/doorbell.json']!).beat).toBe(first.at)
    await w.tick(1)
    const next = JSON.parse(w.files['/state/doorbell.json']!)
    expect(next).toMatchObject({ version: first.version, at: first.at })
    expect(Date.parse(next.beat) - Date.parse(first.at)).toBe(30_000)
    await w.tick(30)
    expect(Date.parse(JSON.parse(w.files['/state/doorbell.json']!).beat) - Date.parse(first.at)).toBe(60_000)
  })

  test('from the live folder (T146) it records the release the folder holds, as live', async ($, on) => {
    const w = world(on, { bell: '' })
    w.files['*/.release'] = 'b2b2b2b2b2\n'
    await start($)
    expect(JSON.parse(w.files['/state/doorbell.json']!)).toMatchObject({ version: 'b2b2b2b2b2', live: true })
    // a sync's reload, the folder holding the next release: the version moves on
    w.files['*/.release'] = 'c3c3c3c3c3\n'
    await reload($)
    expect(JSON.parse(w.files['/state/doorbell.json']!)).toMatchObject({ version: 'c3c3c3c3c3', live: true })
  })

  test('outside a Ringmaster PM session it stays quiet', async ($, on) => {
    const w = world(on, { bell: '', pm: false })
    await start($)
    w.append(ans('D1', 'yes'))
    await w.tick(3)
    expect(w.out.prompts).toEqual([])
    expect(w.files[OFFSET]).toBeUndefined()
  })
})
