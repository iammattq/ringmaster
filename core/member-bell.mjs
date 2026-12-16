// The check-in and the interactive PM show the same choices. The standalone
// Claude plugin mirrors these words in doorbell/hooks/bell.ts.
export function codexReplyChoices(who) {
  return `ringmaster reply ${who} "<answer>" resumes Codex. ringmaster reply --ack ${who} closes this without a run. If you already took the work, use ringmaster reply --end ${who} "<why>".`;
}
