// One board serves both projects, including identical member names and card IDs.
import { readFileSync } from "node:fs";
import { projectPaths, stateFor } from "../../core/paths.mjs";
import { memberState, newestTranscript, sendNote } from "../../core/card-note.mjs";
import { thread } from "../../core/card-chat.mjs";
import { lastContext } from "../../core/transcript.mjs";

process.once("message", workers => {
  const cards = workers.map(w => ({ ...w, p: projectPaths(w.root) }));
  process.once("message", () => {
    process.send(cards.map(({ p, id }) => thread(p, id)));
    process.disconnect();
  });
  process.send(cards.map(({ p, id, session }) => {
    const state = memberState(p, id);
    const file = state.codex
      ? JSON.parse(readFileSync(stateFor(p.name) + "/codex/" + state.member + ".json", "utf8")).transcript
      : newestTranscript(p.team + "/" + state.member);
    return { state, input: lastContext(file), error: sendNote(p, id, "note-" + session) };
  }));
});
