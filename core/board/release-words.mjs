// A released version's Mac check in words (T511 r2), for the server (core/release.mjs) and the board's page alike:
// no Node imports here.

/** Whether version `v`'s Mac run (`v.mac`, releases.json) failed or was lost: its fix comes before any tag. */
export const macDown = (v) => v?.mac?.state === "failed" || v?.mac?.state === "lost";

/** What a version the designer said go on is doing: waiting on its Mac check, its check down, or the PM tagging it. */
export const releasingWords = (v) => v?.mac?.state === "running" ? "it's waiting on its Mac check, then the PM tags it"
  : macDown(v) ? `its Mac check ${v.mac.state === "failed" ? "failed" : "was lost"}: the PM fixes it before tagging` : "the PM is tagging it";
