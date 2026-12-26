// T963: a safety review at its round limit leaves the draft of its rounds question in the PM's inbox, and the PM posts it.
import type { SpawnSyncReturns } from "node:child_process";
import fs from "node:fs";
import { expect } from "vitest";

type Ran = SpawnSyncReturns<string>;
/** The lines the rounds drafts are on, in the project's data folder. */
export const drafts = (data: string) => { try { return fs.readFileSync(data + "/inbox/kept.jsonl", "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
/** The review's run `r` as it was; when it was refused with a rounds question for the PM to ask, the PM has posted its draft
 *  with `ask` (ringmaster ask, as the PM). */
export function pmAsks(r: Ran, data: string, ask: (item: string) => Ran): Ran {
  const id = /on (D-\S+), which the PM asks/.exec(r.stderr)?.[1];
  if (!id) return r;
  const posted = ask(JSON.stringify(drafts(data).findLast(l => l.draft?.id === id).draft));
  expect(posted.status, posted.stderr).toBe(0);
  return r;
}
