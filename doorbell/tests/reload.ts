// A hot reload of the doorbell as a test stages it (T146): the PM runs the doorbell from a folder each sync refreshes,
// and Claude Code reloads the mod when it changes, running `register` and `session.start` again in a fresh environment.
// session.start comes once per load, so the doorbell's session.start sets every module variable back as a fresh load
// has it before reading back what it kept in $.state: raising it again is the reload, as far as the module's state goes.
// (The one-second timer stays: the engine stops the old copy's, the new session.start starts the same poll.)
export async function reload($: any) {
  await $.session.start({ source: 'startup', sessionId: 's1', cwd: '/p/proj' } as never)
}
